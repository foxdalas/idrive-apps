/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
#include "mesh_layer.h"

#include <algorithm>
#include <cctype>
#include <cerrno>
#include <cstdio>
#include <cstdlib>
#include <set>

#include "log.h"

namespace crs {

unsigned MeshData::attributes() const { return geometry_attributes(geometry()); }

size_t MeshData::bytes() const
{
    return (position.size() + normal.size() + texcoord.size() + color.size() + texcoord1.size() + texcoord2.size() +
            color1.size()) * 4 + index.size() * 2;
}

Geometry MeshData::geometry() const
{
    Geometry g;
    g.vertices = vertices;
    g.indices = (uint32_t)index.size();
    g.position = position.data();
    g.normal = normal.empty() ? nullptr : normal.data();
    g.texcoord = texcoord.empty() ? nullptr : texcoord.data();
    g.color = color.empty() ? nullptr : color.data();
    g.texcoord1 = texcoord1.empty() ? nullptr : texcoord1.data();
    g.texcoord2 = texcoord2.empty() ? nullptr : texcoord2.data();
    g.color1 = color1.empty() ? nullptr : color1.data();
    g.index = index.data();
    return g;
}

MeshLayer::MeshLayer(uint32_t id, int target, uint64_t seq, crk::UploadPacer &pacer, const MeshParams &mp)
    : Layer(id, target, seq, pacer), mesh(mp)
{
}

namespace {

/* A whole number as GLSL writes one (decimal, 0x hex, 0 octal, a u
 * suffix) that fits 32 bits; false for anything else, a sign or a space
 * included. */
bool literal(const std::string &t, uint64_t *v)
{
    std::string d = t;
    if (!d.empty() && (d.back() == 'u' || d.back() == 'U'))
        d.pop_back();
    if (d.empty() || !std::isdigit((unsigned char)d[0]))
        return false;
    errno = 0;
    char *end = nullptr;
    const unsigned long long n = std::strtoull(d.c_str(), &end, 0);
    if (!end || *end || errno == ERANGE || n > UINT32_MAX)
        return false;
    *v = n;
    return true;
}

/* A #define line: its name and, when what follows the name (comments
 * aside) is a single literal, its value. False: not a #define. *valid
 * false: a #define of anything else (an expression, a function-like
 * macro, a continued line, nothing), which no size may use. */
bool define_line(const std::string &line, std::string *name, uint64_t *v, bool *valid)
{
    size_t i = 0;
    auto spaces = [&]() {
        while (i < line.size() && (line[i] == ' ' || line[i] == '\t'))
            i++;
    };
    if (i >= line.size() || line[i] != '#')
        return false;
    i++;
    spaces();
    if (line.compare(i, 6, "define") != 0 || i + 6 >= line.size() || (line[i + 6] != ' ' && line[i + 6] != '\t'))
        return false;
    i += 6;
    spaces();
    const size_t start = i;
    while (i < line.size() && (std::isalnum((unsigned char)line[i]) || line[i] == '_'))
        i++;
    *name = line.substr(start, i - start);
    *valid = false;
    if (name->empty() || std::isdigit((unsigned char)(*name)[0]) || (i < line.size() && line[i] == '('))
        return !name->empty();
    /* the rest, its comments taken out */
    std::string rest;
    for (; i < line.size(); i++) {
        if (line.compare(i, 2, "//") == 0)
            break;
        if (line.compare(i, 2, "/*") == 0) {
            const size_t end = line.find("*/", i + 2);
            if (end == std::string::npos)
                return true;   /* a comment going on past the line */
            rest += ' ';
            i = end + 1;
            continue;
        }
        rest += line[i];
    }
    const size_t a = rest.find_first_not_of(" \t\r");
    if (a == std::string::npos)
        return true;
    const size_t b = rest.find_last_not_of(" \t\r");
    const std::string value = rest.substr(a, b - a + 1);
    if (value.find_first_of(" \t\\") != std::string::npos)
        return true;
    *valid = literal(value, v);
    return true;
}

}  // namespace

bool uniform_vectors(const std::string &src, uint32_t *out, std::string *why)
{
    /* words, with punctuation as words of their own; comments gone; the
     * whole-number #defines kept (the largest where one is defined twice,
     * so every #if branch counts at its most) */
    std::vector<std::string> w;
    std::map<std::string, uint64_t> defines;
    std::set<std::string> unsized;   /* #defined as anything but a literal */
    std::string cur;
    auto flush = [&]() {
        if (!cur.empty())
            w.push_back(cur);
        cur.clear();
    };
    for (size_t i = 0; i < src.size(); i++) {
        const char c = src[i];
        if (src.compare(i, 2, "//") == 0) {
            flush();
            const size_t nl = src.find('\n', i);
            i = nl == std::string::npos ? src.size() : nl;
        } else if (src.compare(i, 2, "/*") == 0) {
            flush();
            const size_t end = src.find("*/", i + 2);
            i = end == std::string::npos ? src.size() : end + 1;
        } else if (c == '#' && (i == 0 || src[i - 1] == '\n' || src[i - 1] == ' ' || src[i - 1] == '\t')) {
            flush();
            size_t nl = src.find('\n', i);
            if (nl == std::string::npos)
                nl = src.size();
            std::string name;
            uint64_t v = 0;
            bool valid = false;
            if (define_line(src.substr(i, nl - i), &name, &v, &valid)) {
                if (!valid)
                    unsized.insert(name);
                else if (!defines.count(name) || defines[name] < v)
                    defines[name] = v;
            }
            i = nl;
        } else if (std::isalnum((unsigned char)c) || c == '_') {
            cur += c;
        } else {
            flush();
            if (!std::isspace((unsigned char)c))
                w.push_back(std::string(1, c));
        }
    }
    flush();
    auto width = [](const std::string &t) -> int {
        static const struct { const char *name; int vectors; } types[] = {
            {"float", 1}, {"int", 1},   {"uint", 1},  {"bool", 1},  {"vec2", 1},  {"vec3", 1},  {"vec4", 1},
            {"ivec2", 1}, {"ivec3", 1}, {"ivec4", 1}, {"uvec2", 1}, {"uvec3", 1}, {"uvec4", 1}, {"bvec2", 1},
            {"bvec3", 1}, {"bvec4", 1}, {"mat2", 2},  {"mat3", 3},  {"mat4", 4},  {"mat2x2", 2}, {"mat3x3", 3},
            {"mat4x4", 4}, {"mat2x3", 2}, {"mat2x4", 2}, {"mat3x2", 3}, {"mat3x4", 3}, {"mat4x2", 4}, {"mat4x3", 4}};
        for (const auto &x : types)
            if (t == x.name)
                return x.vectors;
        if (t.compare(0, 7, "sampler") == 0 || t.compare(0, 8, "isampler") == 0 || t.compare(0, 8, "usampler") == 0)
            return 0;
        return -1;
    };
    uint64_t n = 0;
    for (size_t i = 0; i < w.size(); i++) {
        if (w[i] != "uniform")
            continue;
        size_t k = i + 1;
        while (k < w.size() && (w[k] == "highp" || w[k] == "mediump" || w[k] == "lowp"))
            k++;
        if (k >= w.size())
            break;
        const int each = width(w[k]);
        if (each < 0) {
            *why = "a uniform of type " + w[k] +
                   " (a struct or a block) is not counted: declare its members as plain uniforms";
            return false;
        }
        /* name [size] , name [size] ... ; */
        for (k++; k < w.size() && w[k] != ";";) {
            const std::string name = w[k++];
            if (width(name) >= 0 || !(std::isalpha((unsigned char)name[0]) || name[0] == '_')) {
                *why = "a uniform declaration not counted near " + name;
                return false;
            }
            uint64_t elements = 1;
            if (k < w.size() && w[k] == "[") {
                const std::string size = k + 1 < w.size() ? w[k + 1] : "";
                uint64_t v = 0;
                auto d = defines.find(size);
                if (unsized.count(size)) {
                    *why = "uniform " + name + "'s array size " + size +
                           " is #defined as other than a whole number, not counted";
                    return false;
                }
                if (k + 2 >= w.size() || w[k + 2] != "]" || !(literal(size, &v) || d != defines.end())) {
                    *why = "uniform " + name + "'s array size is not a number or a #define of one";
                    return false;
                }
                elements = d != defines.end() ? d->second : v;
                k += 3;
                if (k < w.size() && w[k] == "[") {
                    *why = "uniform " + name + " is an array of arrays, not counted";
                    return false;
                }
            }
            /* elements fit 32 bits and each is at most 4: no overflow here,
             * and the sum saturates */
            n = std::min<uint64_t>(n + elements * (uint64_t)each, (uint64_t)UINT32_MAX + 1);
            if (k < w.size() && w[k] == ",")
                k++;
            else if (k < w.size() && w[k] != ";") {
                *why = "a uniform declaration not counted near " + name;
                return false;
            }
        }
        i = k;
    }
    *out = n > UINT32_MAX ? UINT32_MAX : (uint32_t)n;
    return true;
}

bool MeshLayer::create(uint32_t number, Part &p)
{
    p.handle = p.pivot ? g_->node(view_) : g_->part(view_, p.effect, p.look);
    if (!p.handle || !g_->pose(p.handle, p.pose) || (!p.pivot && !apply_draw(p))) {
        log_error("layer %u: part %u refused", id_, number);
        return false;
    }
    p.uniforms.dirty_all();
    p.upload = p.have;
    p.rank = -1;
    return true;
}

bool MeshLayer::add_part(uint32_t part, int effect, unsigned attributes, const PartLook &look, uint32_t parent,
                         std::string *err)
{
    if (parts_.count(part)) {
        *err = "part " + std::to_string(part) + " exists";
        return false;
    }
    if (parts_.size() >= kMaxParts) {
        *err = "at most " + std::to_string(kMaxParts) + " parts a mesh layer";
        return false;
    }
    auto up = parts_.find(parent);
    if (parent && up == parts_.end()) {
        *err = "a part's parent is another part of the layer, made before it";
        return false;
    }
    Part &p = parts_[part];
    p.effect = effect;
    p.pivot = effect == 0;
    p.attributes = attributes;
    p.look = look;
    p.count = look.instances;
    p.parent = parent;
    if (g_ && (!create(part, p) || (parent && !g_->parent(p.handle, up->second.handle)))) {
        if (p.handle)
            g_->drop_part(p.handle);
        parts_.erase(part);
        *err = std::string("the renderer refused the ") + (effect ? "part" : "pivot");
        return false;
    }
    if (effect)
        rerank();
    return true;
}

uint64_t MeshLayer::drawn_indices(uint32_t except) const
{
    uint64_t n = 0;
    for (const auto &kv : parts_)
        if (kv.first != except)
            n += kv.second.drawn();
    return n;
}

bool MeshLayer::apply_draw(const Part &p)
{
    /* as made: visible, every instance */
    if (p.visible && p.count == p.look.instances)
        return true;
    return g_->part_draw(p.handle, p.visible, p.count);
}

bool MeshLayer::within(uint32_t part, uint64_t drawn, std::string *err, uint64_t target_room) const
{
    if (drawn > kMaxPartIndices) {
        *err = "a part draws at most 196605 indices: its indices times its instances drawn";
        return false;
    }
    if (drawn_indices(part) + drawn > kMaxLayerIndices) {
        *err = "a mesh layer's parts draw at most 393216 indices together";
        return false;
    }
    if (drawn_indices(part) + drawn > target_room) {
        *err = "a target's mesh layers draw at most 786432 indices together";
        return false;
    }
    return true;
}

bool MeshLayer::set_draw(uint32_t part, bool visible, uint32_t count, std::string *err, uint64_t target_room,
                         const int32_t *order)
{
    auto it = parts_.find(part);
    if (it == parts_.end()) {
        *err = "no such part";
        return false;
    }
    Part &p = it->second;
    if (p.pivot) {
        *err = "a pivot draws nothing";
        return false;
    }
    if (count > p.look.instances) {
        *err = "count is 0 to the part's instances (" + std::to_string(p.look.instances) + ")";
        return false;
    }
    const bool same = p.visible == visible && p.count == count;
    if (!same && !within(part, p.have && visible ? (uint64_t)p.data.index.size() * count : 0, err, target_room))
        return false;
    /* all of it valid: now changed, the order with the rest */
    if (order && p.order != *order) {
        p.order = *order;
        rerank();
    }
    if (same)
        return true;
    p.visible = visible;
    p.count = count;
    if (g_ && p.handle && !g_->part_draw(p.handle, visible, count)) {
        refusal_ = "the renderer refused part " + std::to_string(part) + "'s instance count";
        log_error("layer %u: %s", id_, refusal_.c_str());
    }
    return true;
}

bool MeshLayer::set_order(uint32_t part, int32_t order, std::string *err)
{
    auto it = parts_.find(part);
    if (it == parts_.end() || it->second.pivot) {
        *err = it == parts_.end() ? "no such part" : "a pivot draws nothing";
        return false;
    }
    if (it->second.order != order) {
        it->second.order = order;
        rerank();
    }
    return true;
}

int32_t MeshLayer::rank(uint32_t part) const
{
    std::vector<std::pair<int32_t, uint32_t>> v;
    for (const auto &kv : parts_)
        if (!kv.second.pivot)
            v.push_back({kv.second.order, kv.first});
    std::sort(v.begin(), v.end());
    for (size_t i = 0; i < v.size(); i++)
        if (v[i].second == part)
            return (int32_t)i;
    return -1;
}

void MeshLayer::rerank()
{
    if (!g_)
        return;
    std::vector<std::pair<int32_t, uint32_t>> v;
    for (const auto &kv : parts_)
        if (!kv.second.pivot && kv.second.handle)
            v.push_back({kv.second.order, kv.first});
    std::sort(v.begin(), v.end());
    for (size_t i = 0; i < v.size(); i++) {
        Part &p = parts_[v[i].second];
        if (p.rank == (int32_t)i)
            continue;
        p.rank = (int32_t)i;
        if (!g_->part_order(p.handle, p.rank))
            log_warn("layer %u: part %u not ordered", id_, v[i].second);
    }
}

bool MeshLayer::draw_state(uint32_t part, bool *visible, uint32_t *count) const
{
    auto it = parts_.find(part);
    if (it == parts_.end())
        return false;
    *visible = it->second.visible;
    *count = it->second.count;
    return true;
}

bool MeshLayer::draw_state(uint32_t part, bool *visible, uint32_t *count, int32_t *order) const
{
    auto it = parts_.find(part);
    if (!draw_state(part, visible, count))
        return false;
    *order = it->second.order;
    return true;
}

size_t MeshLayer::part_bytes(uint32_t part) const
{
    auto it = parts_.find(part);
    return it == parts_.end() ? 0 : it->second.data.bytes();
}

bool MeshLayer::set_geometry(uint32_t part, MeshData &&data, int64_t now_ms, std::string *err,
                             uint64_t target_room)
{
    auto it = parts_.find(part);
    if (it == parts_.end()) {
        *err = "no such part";
        return false;
    }
    Part &p = it->second;
    if (p.pivot) {
        *err = "a pivot draws nothing: it has no geometry";
        return false;
    }
    static const char *const kinds[] = {"whole triangles", "a triangle strip of 3 or more",
                                        "whole lines", "a line loop of 2 or more", "points"};
    const size_t indices = data.index.size();
    if (indices < draw_min(p.look.draw) || indices % draw_step(p.look.draw)) {
        *err = std::string("the part's indices are ") + kinds[(int)p.look.draw];
        return false;
    }
    if (!within(part, p.visible ? (uint64_t)indices * p.count : 0, err, target_room))
        return false;
    const unsigned carries = data.attributes();
    for (const VertexAttribute &a : kVertexAttributes)
        if ((p.attributes & a.bit) && !(carries & a.bit)) {
            *err = std::string("the part's vertex shader reads ") + a.name + ", which the geometry lacks";
            return false;
        }
    if (p.have && now_ms - p.geometry_ms < kGeometryMs) {
        *err = "a part's geometry is replaced at most once a second";
        return false;
    }
    p.data = std::move(data);
    p.have = true;
    p.geometry_ms = now_ms;
    p.upload = g_ != nullptr;
    refusal_.clear();
    return true;
}

bool MeshLayer::set_pose(uint32_t part, const Pose &pose)
{
    auto it = parts_.find(part);
    if (it == parts_.end())
        return false;
    it->second.pose = pose;
    if (g_ && it->second.handle)
        g_->pose(it->second.handle, pose);
    return true;
}

Pose MeshLayer::pose(uint32_t part) const
{
    auto it = parts_.find(part);
    return it == parts_.end() ? Pose() : it->second.pose;
}

/* As EffectLayer::set_uniform(): the value held is not sent again. */
bool MeshLayer::set_uniform(uint32_t part, const std::string &name, const float *v, int n)
{
    auto it = parts_.find(part);
    return it != parts_.end() && it->second.uniforms.set(name, v, n, !animating(part, name));
}

bool MeshLayer::set_uniform(uint32_t part, const std::string &name, UniformType t, const float *v, uint32_t elements)
{
    auto it = parts_.find(part);
    return it != parts_.end() && it->second.uniforms.set(name, t, v, elements, !animating(part, name));
}

std::vector<int> MeshLayer::effects() const
{
    std::vector<int> out;
    for (const auto &kv : parts_)
        if (!kv.second.pivot)
            out.push_back(kv.second.effect);
    return out;
}

bool MeshLayer::ready(int64_t) const
{
    for (const auto &kv : parts_)
        if (kv.second.have)
            return true;
    return false;
}

bool MeshLayer::attach(Graph *g, int64_t, std::string *err)
{
    g_ = g;
    view_ = g->view(drawn_params().rect, mesh.projection, mesh.camera);
    bool good = view_ && g->show(view_, false) && g->order(view_, order_);
    for (auto it = parts_.begin(); good && it != parts_.end(); ++it)
        good = create(it->first, it->second);
    /* each part after them all: a parent may have a higher number */
    for (auto it = parts_.begin(); good && it != parts_.end(); ++it)
        if (it->second.parent)
            good = g->parent(it->second.handle, parts_[it->second.parent].handle);
    if (!good) {
        *err = "mesh view or part refused";
        detach(true);
        return false;
    }
    rerank();
    drawn_ = false;
    refusal_.clear();
    start_animations();
    return true;
}

void MeshLayer::detach(bool drop)
{
    forget_animations();
    for (auto &kv : parts_) {
        if (g_ && drop && kv.second.handle)
            g_->drop_part(kv.second.handle);
        kv.second.handle = 0;
        kv.second.upload = false;
    }
    if (g_ && drop && view_)
        g_->drop_view(view_);
    g_ = nullptr;
    view_ = 0;
    drawn_ = false;
    staged_ = 0;
}

void MeshLayer::arrange(bool drawn, int32_t order)
{
    order_ = order;
    if (!g_)
        return;
    if (drawn != drawn_)
        g_->show(view_, drawn);
    g_->order(view_, order);
    drawn_ = drawn;
}

void MeshLayer::place()
{
    if (!g_)
        return;
    g_->place(view_, drawn_params().rect);
    g_->camera(view_, mesh.projection, mesh.camera);
}

Stage MeshLayer::stage(int64_t now_ms)
{
    staged_ = 0;
    if (!g_ || !drawn_)
        return Stage::Idle;
    bool wrote = false;
    for (auto &kv : parts_) {
        Part &p = kv.second;
        /* Geometry goes while the budget has room, charged at once;
         * resources are made whole, so a later tick takes the rest. */
        if (p.upload && pacer_.ready(now_ms)) {
            p.upload = false;
            if (g_->geometry(p.handle, p.data.geometry())) {
                pacer_.spend(p.data.bytes());
                staged_ += p.data.bytes();
                uploads_++;
                upload_bytes_ += p.data.bytes();
                wrote = true;
            } else {
                refusal_ = "the renderer refused part " + std::to_string(kv.first) + "'s geometry";
                log_error("layer %u: %s", id_, refusal_.c_str());
            }
        }
        wrote = p.uniforms.stage(g_, p.handle) || wrote;
    }
    return wrote ? Stage::Wrote : Stage::Idle;
}

void MeshLayer::committed(bool ok, int64_t)
{
    staged_ = 0;
    if (!ok)
        return;   /* uniforms still dirty: sent again with the next flush */
    for (auto &kv : parts_)
        kv.second.uniforms.committed();
}

std::string MeshLayer::stats() const
{
    char b[96];
    std::snprintf(b, sizeof b, "%zu parts, %llu geometry uploads, %llu KB", parts_.size(),
                  (unsigned long long)uploads_, (unsigned long long)(upload_bytes_ / 1024));
    return b;
}

int MeshLayer::drawable(uint32_t part) const
{
    auto it = parts_.find(part);
    return it == parts_.end() ? 0 : it->second.handle;
}

const char *MeshLayer::animation_error(uint32_t part, const Animation &a) const
{
    if (!part) {
        if (a.property == Animated::Uniform)
            return "uniforms belong to a mesh layer's parts";
        if (a.property == Animated::Scale)
            return "a camera has no scale";
        return a.width == 3 ? nullptr : "the camera's rotate and translate take 3 values";
    }
    if (!parts_.count(part))
        return "no such part";
    if (a.property == Animated::Uniform)
        return a.width == 1 || a.width == 3 || a.width == 4 ? nullptr : "a uniform takes 1, 3 or 4 values";
    return a.width == 3 ? nullptr : "a part's rotate, translate and scale take 3 values";
}

void MeshLayer::restore(uint32_t part, const Animation &a)
{
    if (!part) {
        g_->camera(view_, mesh.projection, mesh.camera);
        return;
    }
    auto it = parts_.find(part);
    if (it == parts_.end())
        return;
    if (a.property == Animated::Uniform) {
        /* written now: a replacement made at a flush restores in that flush */
        it->second.uniforms.dirty(a.uniform);
        if (it->second.handle)
            it->second.uniforms.stage(g_, it->second.handle);
    } else if (it->second.handle)
        g_->pose(it->second.handle, it->second.pose);
}

}  // namespace crs
