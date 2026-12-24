/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* A canvas (PROTOCOL.md "Canvases"): a client's off-screen picture on a
 * target. Its effect and mesh layers draw into it in passes of its own,
 * before the target's, its first pass clearing it; its own and other
 * layers on the target sample it as they sample an asset (bind). It is not
 * drawn on screen and not in the layer stack, so it never makes its target
 * wanted.
 *
 * Its layers see the target's scene through graph(): a Graph that makes
 * their quads and views in the canvas and passes everything else on, so a
 * layer is the same object on screen or in a canvas. Drawn once (once),
 * the canvas is drawn again only in the flushes that change something in it
 * or that it samples (touch()); otherwise every frame while enabled
 * (enable(): while something shown samples it). A depth canvas has a
 * depth-stencil buffer of its own, the one place stencil state is offered:
 * on screen it would reach the display's buffer, which other scenes use. */
#ifndef CRS_CANVAS_H
#define CRS_CANVAS_H

#include <stdint.h>
#include <memory>
#include <string>

#include "graph.h"
#include "layer.h"

namespace crs {

class Canvas {
public:
    /* Its sides, at most kMaxSide; a target's canvases together at most
     * kMaxTargetPixels (each canvas is drawn by the display's GPU). */
    static const uint32_t kMaxSide = 2048;
    static const uint64_t kMaxTargetPixels = 2048 * 2048;

    /* share: the canvas whose buffers it draws in (CanvasSpec::share),
     * attached before it; null: its own. */
    Canvas(uint32_t id, int target, const CanvasSpec &spec, const Canvas *share = nullptr);
    ~Canvas();
    /* Why such a canvas cannot be. */
    static const char *spec_error(const CanvasSpec &spec);

    uint32_t id() const { return id_; }
    int target() const { return target_; }
    const CanvasSpec &spec() const { return spec_; }
    /* What its passes draw: its pixels times its samples. */
    uint64_t pixels() const { return (uint64_t)spec_.w * spec_.h * spec_.samples; }
    /* What it holds of the display's memory, counted in the service's
     * pixel memory: RGBA8 the copy layers sample, and unless it shares
     * another's (shared), what its passes draw in: RGBA8 times its samples,
     * and as much again for a depth-stencil buffer. */
    static uint64_t memory(const CanvasSpec &s, bool shared)
    {
        const uint64_t px = (uint64_t)s.w * s.h;
        return px * 4 + (shared ? 0 : px * 4 * s.samples * (s.depth ? 2 : 1));
    }
    uint64_t memory() const { return memory(spec_, share_ != nullptr); }
    const Canvas *share() const { return share_; }

    /* Made in a published scene; false when the renderer refuses it. */
    bool attach(Graph *g);
    /* The scene goes, or the canvas: dropped from the scene first when
     * drop (its layers' objects dropped before). */
    void detach(bool drop);
    bool attached() const { return handle_ != 0; }
    const std::string &refused() const { return refused_; }
    /* Its handle: a buffer to bind. */
    int buffer() const { return handle_; }
    /* The graph its layers draw through; null while not attached. */
    Graph *graph();

    /* Something in it changed: a canvas drawn once draws again. */
    void touch() { dirty_ = true; }
    /* Drawn in the next flush: every frame while enabled, or once and
     * touched since it was last drawn. */
    bool due() const { return handle_ && (spec_.once ? dirty_ : enabled_); }
    /* Drawn at most fps times a second (the frame guard; 0: no limit): not
     * drawn once, paced (drawn once and redrawn on stage()) while enabled;
     * drawn once, its redraws for a change held to that rate, the changes
     * in between drawn together at the next. */
    void pace(uint32_t fps);
    uint32_t paced() const { return fps_; }
    /* What pace() asked, and whether the renderer has yet to take it (it
     * is asked again at each stage(), kPaceRetryMs apart at most). */
    uint32_t pace_asked() const { return want_; }
    bool pace_pending() const;
    static const int64_t kPaceRetryMs = 100;
    /* Its passes left mixed by a failed pace and a failed putting back
     * (Graph::pace_mixed()): redrawn every frame, at most this far apart,
     * and asked again until every pass agrees. */
    bool pace_mixed() const { return mixed_; }
    static const int64_t kMixedRedrawMs = 16;
    /* Whether it is drawn in a flush now: every frame while enabled; paced,
     * enabled and its time come; drawn once, changed and (held to a rate
     * by pace()) its time come. */
    bool draws_at(int64_t now_ms) const;
    /* The last stage() drew it (a redraw, not only a pace taken). */
    bool drew() const { return drew_; }
    /* What the display's GPU draws each time it is drawn: what its passes
     * draw and its copy. */
    uint64_t draw_pixels() const { return pixels() + (uint64_t)spec_.w * spec_.h; }
    /* Milliseconds to its next paced redraw; -1: none due by time. */
    int64_t wake_in_ms(int64_t now_ms) const;
    /* A canvas drawn every frame drawn or not (Graph::enable_canvas); true
     * when that changed. One drawn once is always enabled. */
    bool enable(bool on);
    /* Its redraw, when due (paced: its time come); the caller flushes. */
    Stage stage(int64_t now_ms = 0);
    void committed(bool ok);

private:
    class Adapter;
    uint32_t id_;
    int target_;
    CanvasSpec spec_;
    const Canvas *share_;
    Graph *g_ = nullptr;
    int handle_ = 0;
    std::unique_ptr<Adapter> adapter_;
    std::string refused_;
    bool dirty_ = false, staged_ = false, enabled_ = true;
    /* want_: the rate pace() asked (0: every frame); applied_: whether the
     * renderer has its passes paced (Graph::pace_canvas() taken); fps_:
     * the rate it is drawn at by that */
    uint32_t want_ = 0, fps_ = 0;
    bool applied_ = false, pace_logged_ = false, drew_ = false;
    bool mixed_ = false;            /* Graph::pace_mixed() after its last refusal */
    int64_t pace_tried_ms_ = -1;    /* its last pace_canvas() while mixed */
    int64_t drawn_ms_ = -1;   /* its last paced redraw */
    void apply_pace();
};

}  // namespace crs

#endif
