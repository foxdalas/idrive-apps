/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
/* The G65 HUD's passes (PROTOCOL.md "Canvas passes") drawn by a GLES 3
 * context on the host (Mesa's software renderer, through EGL loaded at run
 * time) as the service has the display draw them, with the service's own
 * 4-sample copy (canvas_copy.h) and its uniform count (uniform_vectors()):
 * a road strip and three boxes instanced from one uniform array by
 * gl_InstanceID, depth-tested, into a road canvas of 4 samples (2x each
 * side); a driving canvas sharing its buffers, cleared to nothing, an
 * element drawn premultiplied; both resolved; then on screen the road
 * through a screen mask and the driving canvas composited over it. Checks
 * the resolved edges are the average of their samples, depth across
 * instances and against the road, the road canvas's picture kept through
 * the driving canvas's clear, and the blends. Skipped, and says so, where
 * the host has no GLES 3 over EGL; failed instead with CR_REQUIRE_GL set
 * (CI). */
#include <dlfcn.h>

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <string>
#include <vector>

#include "canvas_copy.h"
#include "mesh_layer.h"

namespace {

int failures = 0;

void ok(const char *what, bool good)
{
    std::printf("%s %s\n", good ? "ok  " : "FAIL", what);
    failures += !good;
}

typedef void *(*GetProc)(const char *);
GetProc get_proc = nullptr;
bool es3 = false;   /* the context is GLES 3 */

template <typename F> F gl(const char *name) { return (F)get_proc(name); }

/* A surfaceless GLES 2 context, current; false when there is none. */
bool context(std::string *why)
{
    void *egl = dlopen("libEGL.so.1", RTLD_NOW);
    if (!egl) {
        *why = "no libEGL.so.1";
        return false;
    }
    get_proc = (GetProc)dlsym(egl, "eglGetProcAddress");
    typedef void *Display;
    auto platform_display = (Display(*)(unsigned, void *, const int *))get_proc("eglGetPlatformDisplayEXT");
    auto initialize = (unsigned (*)(Display, int *, int *))dlsym(egl, "eglInitialize");
    auto bind_api = (unsigned (*)(unsigned))dlsym(egl, "eglBindAPI");
    auto choose = (unsigned (*)(Display, const int *, void **, int, int *))dlsym(egl, "eglChooseConfig");
    auto create = (void *(*)(Display, void *, void *, const int *))dlsym(egl, "eglCreateContext");
    auto make_current = (unsigned (*)(Display, void *, void *, void *))dlsym(egl, "eglMakeCurrent");
    Display d = platform_display ? platform_display(0x31DD /* EGL_PLATFORM_SURFACELESS_MESA */, nullptr, nullptr)
                                 : nullptr;
    int major = 0, minor = 0;
    if (!d || !initialize || !initialize(d, &major, &minor)) {
        *why = "no surfaceless EGL display";
        return false;
    }
    bind_api(0x30A0 /* EGL_OPENGL_ES_API */);
    const int config_attrs[] = {0x3040 /* EGL_RENDERABLE_TYPE */, 4 /* EGL_OPENGL_ES2_BIT */, 0x3038};
    void *config = nullptr;
    int n = 0;
    choose(d, config_attrs, &config, 1, &n);
    /* GLES 3 where the host has it (it draws GLSL ES 1.00 too), else 2 */
    const int es3_attrs[] = {0x3098 /* EGL_CONTEXT_CLIENT_VERSION */, 3, 0x3038};
    const int es2_attrs[] = {0x3098, 2, 0x3038};
    void *c = create(d, n ? config : nullptr, nullptr, es3_attrs);
    es3 = c != nullptr;
    if (!c)
        c = create(d, n ? config : nullptr, nullptr, es2_attrs);
    if (!c || !make_current(d, nullptr, nullptr, c)) {
        *why = "no GLES 2 context";
        return false;
    }
    return true;
}

const unsigned GL_FRAGMENT_SHADER = 0x8B30, GL_VERTEX_SHADER = 0x8B31, GL_COMPILE_STATUS = 0x8B81,
               GL_LINK_STATUS = 0x8B82, GL_TEXTURE_2D = 0x0DE1, GL_RGBA = 0x1908, GL_UNSIGNED_BYTE = 0x1401,
               GL_TEXTURE_MIN_FILTER = 0x2801, GL_TEXTURE_MAG_FILTER = 0x2800, GL_TEXTURE_WRAP_S = 0x2802,
               GL_TEXTURE_WRAP_T = 0x2803, GL_CLAMP_TO_EDGE = 0x812F, GL_FRAMEBUFFER = 0x8D40,
               GL_COLOR_ATTACHMENT0 = 0x8CE0, GL_FRAMEBUFFER_COMPLETE = 0x8CD5, GL_COLOR_BUFFER_BIT = 0x4000,
               GL_FLOAT = 0x1406, GL_PACK_ALIGNMENT = 0x0D05, GL_BLEND = 0x0BE2, GL_ONE = 1,
               GL_ONE_MINUS_SRC_ALPHA = 0x0303;

unsigned shader(unsigned kind, const char *src)
{
    const unsigned s = gl<unsigned (*)(unsigned)>("glCreateShader")(kind);
    gl<void (*)(unsigned, int, const char *const *, const int *)>("glShaderSource")(s, 1, &src, nullptr);
    gl<void (*)(unsigned)>("glCompileShader")(s);
    int good = 0;
    gl<void (*)(unsigned, unsigned, int *)>("glGetShaderiv")(s, GL_COMPILE_STATUS, &good);
    if (!good) {
        char log[1024] = {};
        gl<void (*)(unsigned, int, int *, char *)>("glGetShaderInfoLog")(s, sizeof log, nullptr, log);
        std::printf("     %s\n", log);
    }
    return good ? s : 0;
}

/* A text program of the service's, linked; 0 when it does not compile. */
unsigned program(const std::string &vs_src, const std::string &fs_src)
{
    const unsigned vs = shader(GL_VERTEX_SHADER, vs_src.c_str());
    const unsigned fs = shader(GL_FRAGMENT_SHADER, fs_src.c_str());
    if (!vs || !fs)
        return 0;
    const unsigned prog = gl<unsigned (*)()>("glCreateProgram")();
    gl<void (*)(unsigned, unsigned)>("glAttachShader")(prog, vs);
    gl<void (*)(unsigned, unsigned)>("glAttachShader")(prog, fs);
    gl<void (*)(unsigned, unsigned, const char *)>("glBindAttribLocation")(prog, 0, "a_position");
        gl<void (*)(unsigned)>("glLinkProgram")(prog);
    int linked = 0;
    gl<void (*)(unsigned, unsigned, int *)>("glGetProgramiv")(prog, GL_LINK_STATUS, &linked);
    return linked ? prog : 0;
}


const unsigned GL_DEPTH_BUFFER_BIT = 0x0100, GL_STENCIL_BUFFER_BIT = 0x0400, GL_DEPTH_TEST = 0x0B71,
               GL_LESS = 0x0201, GL_RENDERBUFFER = 0x8D41, GL_DEPTH24_STENCIL8 = 0x88F0,
               GL_DEPTH_STENCIL_ATTACHMENT = 0x821A, GL_SRC_ALPHA = 0x0302, GL_FUNC_ADD = 0x8006,
               GL_TEXTURE0 = 0x84C0, GL_NEAREST = 0x2600, GL_LINEAR = 0x2601, GL_TRIANGLE_STRIP = 0x0005, GL_RGBA8 = 0x8058;

/* Logical sides; the canvases draw at twice them (4 samples). */
const int W = 40, H = 12;

struct Target {
    unsigned fbo = 0, tex = 0;
    int w = 0, h = 0;
};

Target target(int w, int h, unsigned depth_rb)
{
    Target t;
    t.w = w;
    t.h = h;
    gl<void (*)(int, unsigned *)>("glGenTextures")(1, &t.tex);
    gl<void (*)(unsigned, unsigned)>("glBindTexture")(GL_TEXTURE_2D, t.tex);
    gl<void (*)(unsigned, int, int, int, int, int, unsigned, unsigned, const void *)>("glTexImage2D")(
        GL_TEXTURE_2D, 0, (int)GL_RGBA8, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
    auto param = gl<void (*)(unsigned, unsigned, int)>("glTexParameteri");
    param(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    param(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    param(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    param(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    gl<void (*)(int, unsigned *)>("glGenFramebuffers")(1, &t.fbo);
    gl<void (*)(unsigned, unsigned)>("glBindFramebuffer")(GL_FRAMEBUFFER, t.fbo);
    gl<void (*)(unsigned, unsigned, unsigned, unsigned, int)>("glFramebufferTexture2D")(
        GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, t.tex, 0);
    if (depth_rb)
        gl<void (*)(unsigned, unsigned, unsigned, unsigned)>("glFramebufferRenderbuffer")(
            GL_FRAMEBUFFER, GL_DEPTH_STENCIL_ATTACHMENT, GL_RENDERBUFFER, depth_rb);
    if (gl<unsigned (*)(unsigned)>("glCheckFramebufferStatus")(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE)
        t.fbo = 0;
    return t;
}

void bind(const Target &t, const float clear[4], bool depth)
{
    gl<void (*)(unsigned, unsigned)>("glBindFramebuffer")(GL_FRAMEBUFFER, t.fbo);
    gl<void (*)(int, int, int, int)>("glViewport")(0, 0, t.w, t.h);
    gl<void (*)(float, float, float, float)>("glClearColor")(clear[0], clear[1], clear[2], clear[3]);
    gl<void (*)(unsigned)>("glClear")(GL_COLOR_BUFFER_BIT | (depth ? GL_DEPTH_BUFFER_BIT | GL_STENCIL_BUFFER_BIT : 0));
}

/* The unit quad, as the service's quads and copy pass have it. */
const float kUnit[] = {0, 0, 1, 0, 0, 1, 1, 1};

void draw(unsigned prog, const float *pos, int vertices, int instances)
{
    gl<void (*)(unsigned)>("glUseProgram")(prog);
    gl<void (*)(unsigned, int, unsigned, unsigned char, int, const void *)>("glVertexAttribPointer")(
        0, 2, GL_FLOAT, 0, 0, pos);
    gl<void (*)(unsigned)>("glEnableVertexAttribArray")(0);
    if (instances > 1)
        gl<void (*)(unsigned, int, int, int)>("glDrawArraysInstanced")(GL_TRIANGLE_STRIP, 0, vertices, instances);
    else
        gl<void (*)(unsigned, int, int)>("glDrawArrays")(GL_TRIANGLE_STRIP, 0, vertices);
}

void enable(unsigned cap, bool on) { gl<void (*)(unsigned)>(on ? "glEnable" : "glDisable")(cap); }

void blend(unsigned src, unsigned dst, unsigned src_a, unsigned dst_a)
{
    enable(GL_BLEND, true);
    gl<void (*)(unsigned, unsigned)>("glBlendEquationSeparate")(GL_FUNC_ADD, GL_FUNC_ADD);
    gl<void (*)(unsigned, unsigned, unsigned, unsigned)>("glBlendFuncSeparate")(src, dst, src_a, dst_a);
}

int uniform(unsigned prog, const char *name) { return gl<int (*)(unsigned, const char *)>("glGetUniformLocation")(prog, name); }

/* u_mvp of the copy: the unit quad over the whole target. */
void unit_mvp(unsigned prog)
{
    const float m[16] = {2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, -1, -1, 0, 1};
    gl<void (*)(int, int, unsigned char, const float *)>("glUniformMatrix4fv")(uniform(prog, "u_mvp"), 1, 0, m);
}

void sample(unsigned prog, const char *name, int unit, unsigned tex)
{
    gl<void (*)(unsigned)>("glActiveTexture")(GL_TEXTURE0 + unit);
    gl<void (*)(unsigned, unsigned)>("glBindTexture")(GL_TEXTURE_2D, tex);
    gl<void (*)(unsigned)>("glUseProgram")(prog);
    gl<void (*)(int, int)>("glUniform1i")(uniform(prog, name), unit);
}

/* The target's pixels, rows from the bottom. */
std::vector<uint8_t> read(const Target &t)
{
    std::vector<uint8_t> px((size_t)t.w * t.h * 4);
    gl<void (*)(unsigned, unsigned)>("glBindFramebuffer")(GL_FRAMEBUFFER, t.fbo);
    gl<void (*)(unsigned, int)>("glPixelStorei")(GL_PACK_ALIGNMENT, 1);
    gl<void (*)(int, int, int, int, unsigned, unsigned, void *)>("glReadPixels")(0, 0, t.w, t.h, GL_RGBA,
                                                                                 GL_UNSIGNED_BYTE, px.data());
    return px;
}

/* Pixel (x, y) of a resolved picture, y in the drawn canvas's rows from the
 * bottom: the copy turns it over, so it is row h-1-y of what was read. */
bool near(const std::vector<uint8_t> &px, int w, int h, int x, int y, int r, int g, int b, int a)
{
    const uint8_t *p = &px[((size_t)(h - 1 - y) * w + x) * 4];
    const int want[4] = {r, g, b, a};
    for (int k = 0; k < 4; k++)
        if (std::abs((int)p[k] - want[k]) > 2) {
            std::printf("     (%d,%d) is %d %d %d %d, not %d %d %d %d\n", x, y, p[0], p[1], p[2], p[3], r, g, b, a);
            return false;
        }
    return true;
}

/* NDC of a logical x or y. */
float nx(float x) { return x / W * 2 - 1; }
float ny(float y) { return y / H * 2 - 1; }

}  // namespace

int main()
{
    std::string why;
    if (!context(&why) || !es3) {
        if (why.empty())
            why = "no GLES 3 context";
        if (std::getenv("CR_REQUIRE_GL")) {
            std::printf("FAIL pipeline GL: %s, and CR_REQUIRE_GL is set\n", why.c_str());
            return 1;
        }
        std::printf("skip pipeline_gl_check: %s: the canvas passes are not drawn on this host\n", why.c_str());
        return 0;
    }
    /* Clip space straight: a rect (x0, y0, x1, y1) and colour an instance,
     * z by instance, from one array by gl_InstanceID. */
    const char *box_vs = "#version 300 es\nin vec2 a_position;\nuniform vec4 u_inst[6];\nuniform float u_z[3];\n"
                         "out vec4 v_c;\nvoid main(){vec4 r=u_inst[gl_InstanceID*2];v_c=u_inst[gl_InstanceID*2+1];"
                         "gl_Position=vec4(mix(r.xy,r.zw,a_position),u_z[gl_InstanceID],1.0);}";
    const char *flat_fs = "#version 300 es\nprecision mediump float;\nin vec4 v_c;\nout vec4 o;\nvoid main(){o=v_c;}";
    const char *rect_vs = "#version 300 es\nin vec2 a_position;\nuniform vec4 u_rect;\nuniform vec4 u_color;\n"
                          "uniform float u_z;\nout vec4 v_c;\nvoid main(){v_c=u_color;"
                          "gl_Position=vec4(mix(u_rect.xy,u_rect.zw,a_position),u_z,1.0);}";
    /* the screen: the road through a mask of the frame's left half, alpha
     * kept; then the driving canvas */
    const char *mask_fs = "#version 300 es\nprecision highp float;\nuniform sampler2D u_road;\nout vec4 o;\n"
                          "void main(){vec4 c=texelFetch(u_road,ivec2(gl_FragCoord.xy),0);"
                          "o=vec4(c.rgb,c.a*(gl_FragCoord.x<20.0?1.0:0.0));}";
    const char *over_fs = "#version 300 es\nprecision highp float;\nuniform sampler2D u_drive;\nout vec4 o;\n"
                          "void main(){o=texelFetch(u_drive,ivec2(gl_FragCoord.xy),0);}";
    uint32_t box_vectors = 0;
    ok("pipeline GL: the box shader's uniforms are 9 vectors by the service's count",
       crs::uniform_vectors(box_vs, &box_vectors, &why) && box_vectors == 9);
    const unsigned box = program(box_vs, flat_fs), rect = program(rect_vs, flat_fs);
    const unsigned copy = program(crs::kCopy4Vs, crs::kCopy4Fs);
    const unsigned mask = program(crs::kCopy4Vs, mask_fs), over = program(crs::kCopy4Vs, over_fs);
    ok("pipeline GL: the service's 4-sample copy and the passes' shaders link", box && rect && copy && mask && over);
    if (!box || !rect || !copy || !mask || !over) {
        std::printf("%d FAILED\n", failures);
        return 1;
    }
    unsigned depth = 0;
    gl<void (*)(int, unsigned *)>("glGenRenderbuffers")(1, &depth);
    gl<void (*)(unsigned, unsigned)>("glBindRenderbuffer")(GL_RENDERBUFFER, depth);
    gl<void (*)(unsigned, unsigned, int, int)>("glRenderbufferStorage")(GL_RENDERBUFFER, GL_DEPTH24_STENCIL8, 2 * W,
                                                                        2 * H);
    const Target drawn = target(2 * W, 2 * H, depth), road = target(W, H, 0), drive = target(W, H, 0),
                 screen = target(W, H, 0);
    ok("pipeline GL: the canvases' buffers complete", drawn.fbo && road.fbo && drive.fbo && screen.fbo);

    /* The road canvas: clear (0,0,0,1); the road over y 0-6 at z 0.5; box
     * A red over x 2-10.5 at z 0.2, B green over x 8-14 behind it, C blue
     * over x 20-30, y 0-8, behind the road. */
    const float road_clear[4] = {0, 0, 0, 1}, none_clear[4] = {0, 0, 0, 0};
    auto uniform4 = gl<void (*)(int, int, const float *)>("glUniform4fv");
    auto uniform1 = gl<void (*)(int, int, const float *)>("glUniform1fv");
    bind(drawn, road_clear, true);
    enable(GL_DEPTH_TEST, true);
    gl<void (*)(unsigned)>("glDepthFunc")(GL_LESS);
    enable(GL_BLEND, false);
    auto rect_draw = [&](float x0, float y0, float x1, float y1, float z, const float c[4]) {
        gl<void (*)(unsigned)>("glUseProgram")(rect);
        const float r[4] = {nx(x0), ny(y0), nx(x1), ny(y1)};
        uniform4(uniform(rect, "u_rect"), 1, r);
        uniform4(uniform(rect, "u_color"), 1, c);
        uniform1(uniform(rect, "u_z"), 1, &z);
        draw(rect, kUnit, 4, 1);
    };
    const float gray[4] = {0.5f, 0.5f, 0.5f, 1};
    rect_draw(0, 0, W, 6, 0.5f, gray);
    gl<void (*)(unsigned)>("glUseProgram")(box);
    const float inst[24] = {nx(2),  ny(2), nx(10.5f), ny(10), 1, 0, 0, 1,   /* A */
                            nx(8),  ny(4), nx(14),    ny(8),  0, 1, 0, 1,   /* B */
                            nx(20), ny(0), nx(30),    ny(8),  0, 0, 1, 1};  /* C */
    const float z[3] = {0.2f, 0.3f, 0.6f};
    uniform4(uniform(box, "u_inst"), 6, inst);
    uniform1(uniform(box, "u_z"), 3, z);
    draw(box, kUnit, 4, 3);
    enable(GL_DEPTH_TEST, false);
    /* its copy pass, before the driving canvas's first */
    bind(road, none_clear, false);
    sample(copy, "u_src", 0, drawn.tex);
    unit_mvp(copy);
    draw(copy, kUnit, 4, 1);

    /* The driving canvas in the same buffers: cleared to nothing; a band
     * of half-covering blue over y 9-12 and an opaque white edge at x 30.5,
     * premultiplied (One, OneMinusSrcAlpha). */
    bind(drawn, none_clear, true);
    blend(GL_ONE, GL_ONE_MINUS_SRC_ALPHA, GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
    const float blue_half[4] = {0, 0, 0.5f, 0.5f}, white[4] = {1, 1, 1, 1};
    rect_draw(0, 9, W, H, 0.0f, blue_half);
    rect_draw(30.5f, 0, 35, 4, 0.0f, white);
    enable(GL_BLEND, false);
    bind(drive, none_clear, false);
    sample(copy, "u_src", 0, drawn.tex);
    unit_mvp(copy);
    draw(copy, kUnit, 4, 1);

    /* The screen: the road through the mask (colour SrcAlpha,
     * OneMinusSrcAlpha; alpha One, One), then the driving canvas over it
     * (colour One, OneMinusSrcAlpha; alpha One, One). */
    bind(screen, none_clear, false);
    blend(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ONE, GL_ONE);
    sample(mask, "u_road", 0, road.tex);
    unit_mvp(mask);
    draw(mask, kUnit, 4, 1);
    blend(GL_ONE, GL_ONE_MINUS_SRC_ALPHA, GL_ONE, GL_ONE);
    sample(over, "u_drive", 1, drive.tex);
    unit_mvp(over);
    draw(over, kUnit, 4, 1);
    enable(GL_BLEND, false);

    const std::vector<uint8_t> r = read(road), d = read(drive), s = read(screen);

    /* The filtered copy (kCopy4Filter*, canvas_resolve = filter) against the
     * four reads: the same buffers resolved both ways. First what the passes
     * above drew (the driving canvas's edge), then noise, every pixel's block
     * four unrelated values in each channel. The four reads are the average
     * to the nearest step; the filter's is within a whole step of it (a
     * GPU's filter weighs in fixed point and rounds its own way: Mesa's is
     * a step low on more than half of the noise), so the two are at most a
     * step of 255 apart, and the same where a block's four are equal. That
     * is why the four reads stay the default. */
    const unsigned fcopy = program(crs::kCopy4FilterVs, crs::kCopy4FilterFs);
    ok("pipeline GL: the filtered 4-sample copy links", fcopy != 0);
    if (fcopy) {
        auto filter = [&](unsigned f) {
            gl<void (*)(unsigned, unsigned)>("glBindTexture")(GL_TEXTURE_2D, drawn.tex);
            auto param = gl<void (*)(unsigned, unsigned, int)>("glTexParameteri");
            param(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, (int)f);
            param(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, (int)f);
        };
        const Target alt = target(W, H, 0);
        auto resolve = [&](unsigned prog, const Target &to) {
            enable(GL_BLEND, false);
            bind(to, none_clear, false);
            sample(prog, "u_src", 0, drawn.tex);
            unit_mvp(prog);
            draw(prog, kUnit, 4, 1);
            return read(to);
        };
        filter(GL_LINEAR);
        const std::vector<uint8_t> df = resolve(fcopy, alt);
        int scene_diff = 0;
        for (size_t k = 0; k < d.size(); k++)
            scene_diff = std::max(scene_diff, std::abs((int)d[k] - (int)df[k]));
        ok("pipeline GL: filtered copy: the driving canvas resolved the same, within a step", scene_diff <= 1);
        std::printf("     the driving canvas: the two copies differ by at most %d of 255\n", scene_diff);
        ok("pipeline GL: filtered copy: the edge at x 30.5 half covering, as the four reads have it",
           near(df, W, H, 30, 2, 128, 128, 128, 128) && near(df, W, H, 31, 2, 255, 255, 255, 255));
        /* noise */
        std::vector<uint8_t> noise((size_t)2 * W * 2 * H * 4);
        uint32_t seed = 12345;
        for (uint8_t &b : noise) {
            seed = seed * 1664525u + 1013904223u;
            b = (uint8_t)(seed >> 24);
        }
        gl<void (*)(unsigned, unsigned)>("glBindTexture")(GL_TEXTURE_2D, drawn.tex);
        gl<void (*)(unsigned, int)>("glPixelStorei")(0x0CF5 /* GL_UNPACK_ALIGNMENT */, 1);
        gl<void (*)(unsigned, int, int, int, int, int, unsigned, unsigned, const void *)>("glTexSubImage2D")(
            GL_TEXTURE_2D, 0, 0, 0, 2 * W, 2 * H, GL_RGBA, GL_UNSIGNED_BYTE, noise.data());
        const std::vector<uint8_t> nf = resolve(fcopy, alt);
        filter(GL_NEAREST);
        const std::vector<uint8_t> ne = resolve(copy, alt);
        /* read row y from the bottom is drawn rows 2(H-1-y) and 2(H-1-y)+1 */
        int worst_f = 0, worst_e = 0, apart = 0, differ = 0, differ_off_half = 0, halves = 0;   /* in quarter steps */
        for (int y = 0; y < H; y++)
            for (int x = 0; x < W; x++)
                for (int c = 0; c < 4; c++) {
                    const int sy = 2 * (H - 1 - y);
                    auto at = [&](int dx, int dy) { return (int)noise[((size_t)(sy + dy) * 2 * W + 2 * x + dx) * 4 + c]; };
                    const int sum = at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1);
                    const int f = nf[((size_t)y * W + x) * 4 + c], e = ne[((size_t)y * W + x) * 4 + c];
                    worst_f = std::max(worst_f, std::abs(4 * f - sum));
                    worst_e = std::max(worst_e, std::abs(4 * e - sum));
                    apart = std::max(apart, std::abs(f - e));
                    differ += f != e;
                    halves += sum % 4 == 2;
                    differ_off_half += f != e && sum % 4 != 2;
                }
        ok("pipeline GL: the four reads: every pixel the average of its block, to the nearest step", worst_e <= 2);
        ok("pipeline GL: filtered copy: every pixel within a step of the average of its block", worst_f <= 4);
        ok("pipeline GL: filtered copy: at most one step from the four reads", apart <= 1);
        std::printf("     noise, %d values: the filtered copy at most %d/4 of a step from the average (the four reads "
                    "%d/4); %d differ between the two, by at most %d (%d of them where the average is no half; %d "
                    "averages are a half)\n",
                    W * H * 4, worst_f, worst_e, differ, apart, differ_off_half, halves);
        /* flat blocks: the same either way */
        std::vector<uint8_t> flat((size_t)2 * W * 2 * H * 4);
        for (int y = 0; y < 2 * H; y++)
            for (int x = 0; x < 2 * W; x++)
                for (int c = 0; c < 4; c++)
                    flat[((size_t)y * 2 * W + x) * 4 + c] = (uint8_t)((x / 2) * 7 + (y / 2) * 13 + c * 50);
        gl<void (*)(unsigned, unsigned)>("glBindTexture")(GL_TEXTURE_2D, drawn.tex);
        gl<void (*)(unsigned, int, int, int, int, int, unsigned, unsigned, const void *)>("glTexSubImage2D")(
            GL_TEXTURE_2D, 0, 0, 0, 2 * W, 2 * H, GL_RGBA, GL_UNSIGNED_BYTE, flat.data());
        const std::vector<uint8_t> fe = resolve(copy, alt);
        filter(GL_LINEAR);
        const std::vector<uint8_t> ff = resolve(fcopy, alt);
        ok("pipeline GL: filtered copy: a block of four equal samples is that value, as the four reads have it", fe == ff);
    }
    ok("pipeline GL: road canvas: box A red over the road's clear", near(r, W, H, 5, 7, 255, 0, 0, 255));
    ok("pipeline GL: road canvas: A's edge at x 10.5 half A, half B behind it: the average of 4 samples",
       near(r, W, H, 10, 5, 128, 128, 0, 255));
    ok("pipeline GL: road canvas: B green past A, its second instance", near(r, W, H, 12, 5, 0, 255, 0, 255));
    ok("pipeline GL: road canvas: C, the third instance, behind the road: depth kept within the canvas",
       near(r, W, H, 25, 3, 128, 128, 128, 255));
    ok("pipeline GL: road canvas: C's top above the road drawn", near(r, W, H, 25, 7, 0, 0, 255, 255));
    ok("pipeline GL: road canvas: its picture kept through the driving canvas's clear (copy first)",
       near(r, W, H, 5, 10, 0, 0, 0, 255) && near(r, W, H, 5, 1, 128, 128, 128, 255));
    ok("pipeline GL: driving canvas: nothing where nothing is drawn, the road's boxes gone",
       near(d, W, H, 5, 5, 0, 0, 0, 0));
    ok("pipeline GL: driving canvas: the edge at x 30.5 half covering, premultiplied",
       near(d, W, H, 30, 2, 128, 128, 128, 128) && near(d, W, H, 31, 2, 255, 255, 255, 255));
    ok("pipeline GL: screen: the road inside the mask", near(s, W, H, 5, 7, 255, 0, 0, 255) &&
                                                         near(s, W, H, 10, 5, 128, 128, 0, 255));
    ok("pipeline GL: screen: outside the mask, nothing of the road", near(s, W, H, 25, 3, 0, 0, 0, 0));
    ok("pipeline GL: screen: the half blue band over the road's black",
       near(s, W, H, 5, 10, 0, 0, 128, 255));
    ok("pipeline GL: screen: the white edge over nothing, as drawn", near(s, W, H, 30, 2, 128, 128, 128, 128));
    std::printf(failures ? "%d FAILED\n" : "all ok\n", failures);
    return failures ? 1 : 0;
}
