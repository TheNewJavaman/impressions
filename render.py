"""Headless ModernGL renderer — impressionist painting pipeline.

CLI usage:  impressions input.png output.png --strength 0.5
"""

import argparse
import struct
from pathlib import Path

import moderngl
from PIL import Image

VERTEX_SHADER = """
#version 430
in vec2 in_pos;
void main() { gl_Position = vec4(in_pos, 0.0, 1.0); }
"""

QUAD_VERTS = [-1, -1, 1, -1, -1, 1, 1, 1]


def set_uniform(prog, name, value):
    if name in prog:
        prog[name].value = value


def flip_rgb_rows(data, w, h):
    """Flip RGB image data vertically (top-to-bottom <-> bottom-to-top)."""
    stride = w * 3
    rows = [data[i:i + stride] for i in range(0, len(data), stride)]
    rows.reverse()
    return b''.join(rows)


def create_context():
    """Create a GL context on the most capable GPU (prefer discrete over integrated)."""
    # Try EGL backend with device enumeration
    best_ctx = None
    best_score = -1
    for i in range(8):
        try:
            ctx = moderngl.create_standalone_context(backend='egl', device_index=i)
        except Exception:
            break
        renderer = ctx.info.get('GL_RENDERER', '').lower()
        # Score: discrete NVIDIA/AMD > Intel/integrated > unknown
        if 'nvidia' in renderer or 'geforce' in renderer or 'rtx' in renderer:
            score = 3
        elif 'radeon' in renderer and 'integrated' not in renderer:
            score = 2
        elif 'intel' in renderer:
            score = 0
        else:
            score = 1
        if score > best_score:
            if best_ctx is not None:
                best_ctx.release()
            best_ctx = ctx
            best_score = score
        else:
            ctx.release()
    if best_ctx is not None:
        return best_ctx
    # Fallback: default context (uses GLX/env vars)
    return moderngl.create_standalone_context()


def render(w, h, strength, rgb_bottom):
    """Render a single frame and return RGB bytes (bottom-to-top)."""
    ctx = create_context()
    frag_src = (Path(__file__).parent / "shader.frag").read_text()
    version_line = "#version 430\n"
    vbo_data = b"".join(v.to_bytes(4, "little", signed=True) for v in QUAD_VERTS)

    def make_program(define=None):
        src = frag_src
        if define:
            src = src.replace(version_line, version_line + f"#define {define}\n", 1)
        prog = ctx.program(vertex_shader=VERTEX_SHADER, fragment_shader=src)
        vbo = ctx.buffer(vbo_data)
        vao = ctx.vertex_array(prog, [(vbo, "2i", "in_pos")])
        return prog, vao

    prog0, vao0 = make_program("BUFFER_0")
    prog1, vao1 = make_program("BUFFER_1")
    prog_main, vao_main = make_program()

    # Textures and FBOs
    tex0 = ctx.texture((w, h), 3)
    tex0.filter = (moderngl.LINEAR, moderngl.LINEAR)
    tex0.write(rgb_bottom)

    fbo0_tex = ctx.texture((w, h), 4, dtype="f4")
    fbo0 = ctx.framebuffer(color_attachments=[fbo0_tex])

    fbo1_tex = ctx.texture((w, h), 4, dtype="f4")
    fbo1 = ctx.framebuffer(color_attachments=[fbo1_tex])

    final_tex = ctx.texture((w, h), 4)
    final_fbo = ctx.framebuffer(color_attachments=[final_tex])

    tex0_res = (float(w), float(h))
    res = (float(w), float(h))

    # Pass 0: Structure tensor -> FBO0
    fbo0.use()
    ctx.viewport = (0, 0, w, h)
    tex0.use(location=0)
    set_uniform(prog0, "u_tex0", 0)
    set_uniform(prog0, "u_tex0Resolution", tex0_res)
    set_uniform(prog0, "u_resolution", res)
    vao0.render(moderngl.TRIANGLE_STRIP)

    # Pass 1: Kuwahara filter -> FBO1
    fbo1.use()
    ctx.viewport = (0, 0, w, h)
    tex0.use(location=0)
    fbo0_tex.use(location=1)
    set_uniform(prog1, "u_tex0", 0)
    set_uniform(prog1, "u_buffer0", 1)
    set_uniform(prog1, "u_tex0Resolution", tex0_res)
    set_uniform(prog1, "u_resolution", res)
    vao1.render(moderngl.TRIANGLE_STRIP)

    # Main pass: Post-processing -> final FBO
    final_fbo.use()
    ctx.viewport = (0, 0, w, h)
    fbo0_tex.use(location=0)
    fbo1_tex.use(location=1)
    tex0.use(location=2)
    set_uniform(prog_main, "u_buffer0", 0)
    set_uniform(prog_main, "u_buffer1", 1)
    set_uniform(prog_main, "u_tex0", 2)
    set_uniform(prog_main, "u_resolution", res)
    set_uniform(prog_main, "u_strength", strength)
    vao_main.render(moderngl.TRIANGLE_STRIP)

    result = final_fbo.read(components=3)
    ctx.release()
    return result


def main():
    parser = argparse.ArgumentParser(description="Impressionist painting renderer")
    parser.add_argument("input", help="Input image path")
    parser.add_argument("output", nargs="?", default="output.png", help="Output image path")
    parser.add_argument("--strength", type=float, default=1.0,
                        help="Effect strength: 0.0 = original, 1.0 = full effect (default: 1.0)")
    args = parser.parse_args()

    input_path = args.input
    output_path = args.output
    strength = max(0.0, min(1.0, args.strength))

    # Load input — detect format by extension
    if input_path.endswith('.bin'):
        with open(input_path, 'rb') as f:
            w, h = struct.unpack('<II', f.read(8))
            rgb_top = f.read(w * h * 3)
        rgb_bottom = flip_rgb_rows(rgb_top, w, h)
    else:
        pil_img = Image.open(input_path).convert('RGB').transpose(Image.FLIP_TOP_BOTTOM)
        w, h = pil_img.size
        rgb_bottom = pil_img.tobytes()

    # Render
    out_rgb_bottom = render(w, h, strength, rgb_bottom)

    # Save output — detect format by extension
    if output_path.endswith('.bin'):
        out_rgb_top = flip_rgb_rows(out_rgb_bottom, w, h)
        with open(output_path, 'wb') as f:
            f.write(struct.pack('<II', w, h))
            f.write(out_rgb_top)
        print(f"Saved {output_path} ({w}x{h})")
    else:
        out = Image.frombytes("RGB", (w, h), out_rgb_bottom).transpose(Image.FLIP_TOP_BOTTOM)
        out.save(output_path)
        print(f"Saved {output_path} ({w}x{h})")


if __name__ == "__main__":
    main()
