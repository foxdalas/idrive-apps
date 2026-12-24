/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
#include "canvas.h"

#include "log.h"

namespace crs {

/* The target's graph, its quads and views made in the canvas. */
class Canvas::Adapter : public Graph {
public:
    Adapter(Graph *g, int canvas) : g_(g), canvas_(canvas) {}

    int buffer(TexFormat f, uint32_t w, uint32_t h, Sampling s) override { return g_->buffer(f, w, h, s); }
    int buffer(TexFormat f, uint32_t w, uint32_t h, Sampling s, Wrap wrap) override
    {
        return g_->buffer(f, w, h, s, wrap);
    }
    int buffer(TexFormat f, uint32_t w, uint32_t h, const Sampler &s, uint32_t levels) override
    {
        return g_->buffer(f, w, h, s, levels);
    }
    bool write(int buf, uint32_t x, uint32_t y, uint32_t w, uint32_t h, const uint8_t *px) override
    {
        return g_->write(buf, x, y, w, h, px);
    }
    bool write_level(int buf, uint32_t level, uint32_t x, uint32_t y, uint32_t w, uint32_t h,
                     const uint8_t *px) override
    {
        return g_->write_level(buf, level, x, y, w, h, px);
    }
    int immutable_texture(TexFormat f, uint32_t w, uint32_t h, const Sampler &s, uint32_t levels, const uint8_t *data,
                          size_t n) override
    {
        return g_->immutable_texture(f, w, h, s, levels, data, n);
    }
    int quad(int effect, const Rect &r) override { return g_->quad_in(canvas_, effect, r); }
    bool place(int quad, const Rect &r) override { return g_->place(quad, r); }
    bool turn(int quad, const Turn &t) override { return g_->turn(quad, t); }
    bool style(int quad, const PartLook &look) override { return g_->style(quad, look); }
    bool texture(int quad, const char *uniform, int buf) override { return g_->texture(quad, uniform, buf); }
    bool uniform(int quad, const char *name, const float *v, int n) override { return g_->uniform(quad, name, v, n); }
    bool uniform_array(int quad, const char *name, UniformType t, const float *v, uint32_t elements) override
    {
        return g_->uniform_array(quad, name, t, v, elements);
    }
    bool show(int quad, bool on) override { return g_->show(quad, on); }
    bool order(int quad, int32_t order) override { return g_->order(quad, order); }
    void drop_quad(int quad) override { g_->drop_quad(quad); }
    void drop_buffer(int buf) override { g_->drop_buffer(buf); }
    int view(const Rect &r, const Projection &p, const Pose &camera) override
    {
        return g_->view_in(canvas_, r, p, camera);
    }
    bool camera(int view, const Projection &p, const Pose &camera) override { return g_->camera(view, p, camera); }
    void drop_view(int view) override { g_->drop_view(view); }
    int part(int view, int effect, const PartLook &look) override { return g_->part(view, effect, look); }
    int node(int view) override { return g_->node(view); }
    bool parent(int part, int parent) override { return g_->parent(part, parent); }
    bool part_draw(int part, bool visible, uint32_t instances) override
    {
        return g_->part_draw(part, visible, instances);
    }
    bool part_order(int part, int32_t rank) override { return g_->part_order(part, rank); }
    bool pace_canvas(int canvas, bool paced) override { return g_->pace_canvas(canvas, paced); }
    bool pace_mixed(int canvas) const override { return g_->pace_mixed(canvas); }
    bool geometry(int part, const Geometry &g) override { return g_->geometry(part, g); }
    bool pose(int part, const Pose &p) override { return g_->pose(part, p); }
    void drop_part(int part) override { g_->drop_part(part); }
    int animate(int node, const Animation &a) override { return g_->animate(node, a); }
    void stop(int anim) override { g_->stop(anim); }
    int replace(int anim, int node, const Animation &a, std::function<void()> restore) override
    {
        return g_->replace(anim, node, a, restore);
    }
    /* The target's flush carries the canvas's changes. */
    bool flush(uint64_t) override { return true; }

private:
    Graph *g_;
    int canvas_;
};

Canvas::Canvas(uint32_t id, int target, const CanvasSpec &spec, const Canvas *share)
    : id_(id), target_(target), spec_(spec), share_(share)
{
}

Canvas::~Canvas() {}

Graph *Canvas::graph() { return adapter_.get(); }

const char *Canvas::spec_error(const CanvasSpec &s)
{
    if (s.w < 1 || s.h < 1 || s.w > kMaxSide || s.h > kMaxSide)
        return "a canvas is 1x1 to 2048x2048";
    if (sampling_mips(s.sampler.sampling))
        return "a canvas has no mip levels: sample it nearest, bilinear or one way each";
    if (s.sampler.anisotropy < 1 || s.sampler.anisotropy > 16)
        return "anisotropy is 1 to 16";
    if (s.samples != 1 && s.samples != 4)
        return "a canvas's samples are 1 or 4";
    /* drawn at twice each side: its buffers within what every GLES 3.0
     * GPU makes (2048 a side), none asked for that the display may refuse */
    if (s.samples == 4 && (s.w > kMaxSide / 2 || s.h > kMaxSide / 2))
        return "a canvas of 4 samples is at most 1024x1024 (it is drawn at twice each side)";
    for (float c : s.clear)
        if (!(c >= 0.0f && c <= 1.0f))
            return "clear is four numbers from 0 to 1";
    return nullptr;
}

bool Canvas::attach(Graph *g)
{
    g_ = g;
    CanvasSpec made = spec_;
    made.share = share_ ? share_->buffer() : 0;
    handle_ = share_ && !made.share ? 0 : g->canvas(made);
    if (!handle_) {
        g_ = nullptr;
        refused_ = "the renderer refused the " + std::to_string(spec_.w) + "x" + std::to_string(spec_.h) + " canvas";
        log_error("canvas %u: %s", id_, refused_.c_str());
        return false;
    }
    refused_.clear();
    adapter_.reset(new Adapter(g, handle_));
    dirty_ = enabled_ = true;
    drawn_ms_ = -1;
    applied_ = mixed_ = false;   /* a new canvas draws every frame */
    fps_ = 0;
    pace_tried_ms_ = -1;
    pace_logged_ = false;
    apply_pace();
    return true;
}

void Canvas::pace(uint32_t fps)
{
    if (fps == want_)
        return;
    want_ = fps;
    drawn_ms_ = -1;
    pace_logged_ = false;
    apply_pace();
}

void Canvas::apply_pace()
{
    /* drawn once: its passes stay render-once; its redraws, when it
     * changes, are only held to the rate */
    if (spec_.once) {
        fps_ = want_;
        return;
    }
    if (!g_)
        return;
    const bool on = want_ != 0;
    if (on != applied_ || mixed_) {
        if (g_->pace_canvas(handle_, on)) {
            applied_ = on;
            if (pace_logged_)
                log_info("canvas %u: %s at last", id_, on ? "paced" : "drawn every frame again");
            pace_logged_ = false;
            mixed_ = false;
        } else {
            /* put back as they were, or left mixed: then which mode its
             * passes are in is not known until a call takes, and it is
             * redrawn at every stage() so none of them stops drawing */
            const bool was = mixed_;
            mixed_ = g_->pace_mixed(handle_);
            if (!pace_logged_ || mixed_ != was) {
                pace_logged_ = true;
                log_warn("canvas %u: not %s; %s until it is", id_, on ? "paced" : "drawn every frame again",
                         mixed_ ? "its passes mixed, all redrawn every frame"
                                : applied_ ? "drawn paced" : "drawn every frame");
            }
        }
    }
    /* the rate it is drawn at as the renderer has it: every frame while
     * its passes are not paced or are mixed; paced at the rate asked, or
     * at the last one while a return to every frame is not taken */
    if (!applied_ || mixed_)
        fps_ = 0;
    else if (want_)
        fps_ = want_;
}

bool Canvas::pace_pending() const { return g_ && !spec_.once && ((want_ != 0) != applied_ || mixed_); }

bool Canvas::draws_at(int64_t now_ms) const
{
    if (!handle_)
        return false;
    const bool rate_ok = !fps_ || drawn_ms_ < 0 || now_ms - drawn_ms_ >= 1000 / fps_;
    if (spec_.once)
        return dirty_ && rate_ok;
    return enabled_ && rate_ok;
}

int64_t Canvas::wake_in_ms(int64_t now_ms) const
{
    if (mixed_ && g_)
        return kMixedRedrawMs;
    if (pace_pending())
        return kPaceRetryMs;
    if (!g_ || !fps_ || (spec_.once ? !dirty_ : !enabled_))
        return -1;
    if (drawn_ms_ < 0)
        return 1;
    const int64_t at = drawn_ms_ + 1000 / fps_;
    return at > now_ms ? at - now_ms : 1;
}

bool Canvas::enable(bool on)
{
    if (!g_ || spec_.once || on == enabled_)
        return false;
    if (!g_->enable_canvas(handle_, on)) {
        log_warn("canvas %u: not %s", id_, on ? "enabled" : "disabled");
        return false;
    }
    enabled_ = on;
    return true;
}

void Canvas::detach(bool drop)
{
    if (g_ && drop && handle_)
        g_->drop_canvas(handle_);
    adapter_.reset();
    g_ = nullptr;
    handle_ = 0;
    staged_ = false;
}

Stage Canvas::stage(int64_t now_ms)
{
    staged_ = false;
    /* a pace the renderer took now goes in this flush; while its passes
     * are mixed, asked again kPaceRetryMs apart */
    bool took = false;
    if (pace_pending() && (!mixed_ || pace_tried_ms_ < 0 || now_ms - pace_tried_ms_ >= kPaceRetryMs)) {
        pace_tried_ms_ = now_ms;
        apply_pace();
        took = !pace_pending();
    }
    drew_ = false;
    /* mixed: its render-once passes redrawn each time, the others drawing
     * every frame anyway, so all of it stays drawn */
    if (g_ && mixed_) {
        if (!g_->redraw(handle_))
            return Stage::Failed;
        drawn_ms_ = now_ms;
        drew_ = staged_ = true;
        return Stage::Wrote;
    }
    /* paced, or drawn once and changed: drawn when its time has come; a
     * change before then waits, kept, for that draw */
    const bool paced = !spec_.once && fps_;
    if (!g_ || !(paced || spec_.once) || !draws_at(now_ms))
        return took ? Stage::Wrote : Stage::Idle;
    if (!g_->redraw(handle_))
        return Stage::Failed;
    drawn_ms_ = now_ms;
    drew_ = staged_ = true;
    return Stage::Wrote;
}

void Canvas::committed(bool ok)
{
    if (staged_ && ok)
        dirty_ = false;
    staged_ = false;
}

}  // namespace crs
