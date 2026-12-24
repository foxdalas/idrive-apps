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

/* A word of an identifier's shape. */
bool word(const std::string &t)
{
    return !t.empty() && (std::isalpha((unsigned char)t[0]) || t[0] == '_');
}

/* The vectors one of a type takes; 0 a sampler; -1 not a type counted. */
int type_vectors(const std::string &t)
{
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
}

/* A word a declaration is made of: a macro of that name, or one that
 * becomes it, could declare what is not written. */
bool declares(const std::string &t)
{
    static const char *const words[] = {"uniform", "struct", "const", "layout", "highp", "mediump", "lowp",
                                        "precision", "in", "out", "inout", "attribute", "varying", "void"};
    for (const char *x : words)
        if (t == x)
            return true;
    return type_vectors(t) >= 0;
}

/* Text into words, punctuation as words of its own. */
void words_of(const std::string &text, std::vector<std::string> *w)
{
    std::string cur;
    for (const char c : text) {
        if (std::isalnum((unsigned char)c) || c == '_') {
            cur += c;
            continue;
        }
        if (!cur.empty())
            w->push_back(cur);
        cur.clear();
        if (!std::isspace((unsigned char)c))
            w->push_back(std::string(1, c));
    }
    if (!cur.empty())
        w->push_back(cur);
}

}  // namespace

bool uniform_vectors(const std::string &source, uint32_t *out, std::string *why)
{
    /* Lines as GLSL ends them (\n, \r, \r\n), so no comment hides one. A
     * backslash is a line continuation or nothing GLSL has. */
    std::string src;
    for (size_t i = 0; i < source.size(); i++) {
        if (source[i] == '\\') {
            *why = "a backslash (a continued line) is not counted";
            return false;
        }
        if (source[i] == '\r') {
            src += '\n';
            if (i + 1 < source.size() && source[i + 1] == '\n')
                i++;
        } else {
            src += source[i];
        }
    }
    /* Comments out first, each a space as the compiler reads them, so a
     * directive after one is still a directive. */
    std::string text;
    for (size_t i = 0; i < src.size(); i++) {
        if (src.compare(i, 2, "//") == 0) {
            const size_t nl = src.find('\n', i);
            if (nl == std::string::npos)
                break;
            i = nl - 1;
        } else if (src.compare(i, 2, "/*") == 0) {
            const size_t end = src.find("*/", i + 2);
            text += ' ';
            if (end == std::string::npos)
                break;
            i = end + 1;
        } else {
            text += src[i];
        }
    }
    /* The directives: a #define of one whole number (in parentheses or
     * not) sizes arrays, the largest where a name has several, so every
     * #if branch counts at its most. Any other #define only has to stay
     * out of the declarations: none is function-like, none is of or
     * becomes a word a declaration is made of, and #undef is refused, so
     * what is counted below is what the compiler reads. */
    std::vector<std::string> w;
    std::map<std::string, uint64_t> defines;
    std::set<std::string> unsized;   /* #defined as anything but a literal */
    bool plain = true;               /* every #define a literal's */
    for (size_t at = 0; at <= text.size();) {
        size_t nl = text.find('\n', at);
        if (nl == std::string::npos)
            nl = text.size();
        const std::string line = text.substr(at, nl - at);
        at = nl + 1;
        const size_t first = line.find_first_not_of(" \t\f\v");
        if (first == std::string::npos)
            continue;
        if (line[first] != '#') {
            words_of(line, &w);
            continue;
        }
        std::vector<std::string> d;
        words_of(line.substr(first + 1), &d);
        if (d.empty())
            continue;
        if (d[0] == "undef") {
            *why = "#undef is not counted";
            return false;
        }
        if (d[0] != "define")
            continue;
        if (d.size() < 2 || !word(d[1])) {
            *why = "a #define without a name is not counted";
            return false;
        }
        const std::string &name = d[1];
        if (declares(name)) {
            *why = "#define " + name + " redefines a word of the language, not counted";
            return false;
        }
        /* function-like: the ( right after the name, no space between */
        const size_t name_at = line.find(name, line.find("define", first) + 6);
        if (name_at + name.size() < line.size() && line[name_at + name.size()] == '(') {
            *why = "#define " + name + "(...) is a function-like macro, not counted";
            return false;
        }
        for (size_t k = 2; k < d.size(); k++)
            if (declares(d[k])) {
                *why = "#define " + name + " holds " + d[k] + ", a word declarations are made of: not counted";
                return false;
            }
        uint64_t v = 0;
        const bool bare = d.size() == 3 && literal(d[2], &v);
        const bool wrapped = d.size() == 5 && d[2] == "(" && d[4] == ")" && literal(d[3], &v);
        if (!bare && !wrapped) {
            unsized.insert(name);
            plain = false;
        } else if (!defines.count(name) || defines[name] < v) {
            defines[name] = v;
        }
    }
    /* A const int's or uint's number sizes arrays as well, where every
     * #define is a literal's (so the words are the compiler's) and the
     * name is given a value nowhere else. */
    auto constant = [&](const std::string &name, uint64_t *v) {
        bool found = false;
        uint64_t most = 0;
        for (size_t i = 0; i + 1 < w.size(); i++) {
            if (w[i] != name || w[i + 1] != "=" || (i + 2 < w.size() && w[i + 2] == "="))
                continue;
            if (i > 0 && (w[i - 1] == "=" || w[i - 1] == "!" || w[i - 1] == "<" || w[i - 1] == ">"))
                continue;
            uint64_t n = 0;
            if (!plain || i < 2 || w[i - 2] != "const" || (w[i - 1] != "int" && w[i - 1] != "uint") ||
                i + 3 >= w.size() || !literal(w[i + 2], &n) || w[i + 3] != ";")
                return false;
            found = true;
            most = std::max(most, n);
        }
        *v = most;
        return found;
    };
    /* [size]: a number, a #define of one or a const of one (the largest of
     * all the name has). k at the [; past the ] after. */
    auto sized = [&](const std::string &name, size_t *k, uint64_t *elements) {
        const std::string size = *k + 1 < w.size() ? w[*k + 1] : "";
        if (unsized.count(size)) {
            *why = "uniform " + name + "'s array size " + size + " is #defined as other than a whole number, not counted";
            return false;
        }
        uint64_t v = 0, c = 0;
        const auto d = defines.find(size);
        const bool number = literal(size, &v), is_const = word(size) && constant(size, &c);
        if (*k + 2 >= w.size() || w[*k + 2] != "]" || !(number || d != defines.end() || is_const)) {
            *why = "uniform " + name + "'s array size is not a number, a #define of one or a const int of one";
            return false;
        }
        *elements = number ? v : std::max(d != defines.end() ? d->second : 0, is_const ? c : 0);
        *k += 3;
        if (*k < w.size() && w[*k] == "[") {
            *why = "uniform " + name + " is an array of arrays, not counted";
            return false;
        }
        return true;
    };
    uint64_t n = 0;
    int depth = 0;
    for (size_t i = 0; i < w.size(); i++) {
        if (w[i] == "(")
            depth++;
        else if (w[i] == ")" && depth > 0)
            depth--;
        if (w[i] != "uniform")
            continue;
        if (depth) {
            *why = "a uniform declared inside parentheses is not counted";
            return false;
        }
        size_t k = i + 1;
        while (k < w.size() && (w[k] == "highp" || w[k] == "mediump" || w[k] == "lowp"))
            k++;
        if (k >= w.size()) {
            *why = "a uniform declaration not counted at the shader's end";
            return false;
        }
        const int each = type_vectors(w[k]);
        if (each < 0) {
            *why = "a uniform of type " + w[k] +
                   " (a struct or a block) is not counted: declare its members as plain uniforms";
            return false;
        }
        k++;
        /* type[size] name: every name an array of it */
        uint64_t of_type = 0;
        const bool typed = k < w.size() && w[k] == "[";
        if (typed && !sized(w[k - 1], &k, &of_type))
            return false;
        /* name [size] , name [size] ... ; */
        bool closed = false;
        while (k < w.size()) {
            const std::string name = w[k++];
            if (!word(name) || declares(name) || defines.count(name) || unsized.count(name)) {
                *why = "a uniform declaration not counted near " + name;
                return false;
            }
            uint64_t elements = typed ? of_type : 1;
            if (k < w.size() && w[k] == "[") {
                if (typed) {
                    *why = "uniform " + name + " is an array of arrays, not counted";
                    return false;
                }
                if (!sized(name, &k, &elements))
                    return false;
            }
            /* elements fit 32 bits and each is at most 4: no overflow here,
             * and the sum saturates */
            n = std::min<uint64_t>(n + elements * (uint64_t)each, (uint64_t)UINT32_MAX + 1);
            if (k < w.size() && w[k] == ";") {
                closed = true;
                break;
            }
            if (k >= w.size() || w[k] != ",") {
                *why = "a uniform declaration not counted near " + name;
                return false;
            }
            k++;
        }
        if (!closed) {
            *why = "a uniform declaration not counted at the shader's end";
            return false;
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
