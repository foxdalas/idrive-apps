/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* The copy pass of a canvas of 4 samples (graph.h CanvasSpec::samples):
 * drawn at twice each side, each pixel of what layers sample is the
 * average of its 2x2 block, read exactly (texelFetch, whatever the
 * sampler), turned over as the plain copy is: shown row y from the bottom
 * is drawn rows 2(h-1-y) and 2(h-1-y)+1. A unit quad (a_position 0-1)
 * under u_mvp over the shown buffer. Shared by both RAMSES backends and
 * test/pipeline_gl_check.cpp. */
#ifndef CRS_CANVAS_COPY_H
#define CRS_CANVAS_COPY_H

namespace crs {

static constexpr const char *kCopy4Vs = "#version 300 es\nin vec2 a_position;\nuniform mat4 u_mvp;\n"
                                        "void main() {\n    gl_Position = u_mvp * vec4(a_position, 0.0, 1.0);\n}\n";
static constexpr const char *kCopy4Fs =
    "#version 300 es\nprecision highp float;\nuniform highp sampler2D u_src;\nout vec4 o;\nvoid main() {\n"
    "    ivec2 p = ivec2(gl_FragCoord.xy);\n    ivec2 b = ivec2(2 * p.x, textureSize(u_src, 0).y - 2 * p.y - 2);\n"
    "    o = 0.25 * (texelFetch(u_src, b, 0) + texelFetch(u_src, b + ivec2(1, 0), 0) +\n"
    "                texelFetch(u_src, b + ivec2(0, 1), 0) + texelFetch(u_src, b + ivec2(1, 1), 0));\n}\n";

}  // namespace crs

#endif
