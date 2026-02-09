"""Headless ModernGL renderer replicating glslViewer's 3-pass pipeline."""

import argparse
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

    # Load input image (flip for OpenGL bottom-left origin)
    img = Image.open(input_path).convert("RGBA").transpose(Image.FLIP_TOP_BOTTOM)
    w, h = img.size

    # Headless OpenGL context
    ctx = moderngl.create_standalone_context()

    # Upload input image as texture
    tex0 = ctx.texture((w, h), 4, img.tobytes())
    tex0.filter = (moderngl.LINEAR, moderngl.LINEAR)

    # Intermediate FBOs (float32 for precision)
    fbo0_tex = ctx.texture((w, h), 4, dtype="f4")
    fbo0 = ctx.framebuffer(color_attachments=[fbo0_tex])

    fbo1_tex = ctx.texture((w, h), 4, dtype="f4")
    fbo1 = ctx.framebuffer(color_attachments=[fbo1_tex])

    # Final FBO (uint8 output)
    final_tex = ctx.texture((w, h), 4)
    final_fbo = ctx.framebuffer(color_attachments=[final_tex])

    # Read and compile shader variants
    frag_src = Path("shader.frag").read_text()
    version_line = "#version 430\n"

    def make_program(define=None):
        src = frag_src
        if define:
            src = src.replace(version_line, version_line + f"#define {define}\n", 1)
        prog = ctx.program(vertex_shader=VERTEX_SHADER, fragment_shader=src)
        vbo = ctx.buffer(b"".join(v.to_bytes(4, "little", signed=True) for v in QUAD_VERTS))
        vao = ctx.vertex_array(prog, [(vbo, "2i", "in_pos")])
        return prog, vao

    prog0, vao0 = make_program("BUFFER_0")
    prog1, vao1 = make_program("BUFFER_1")
    prog_main, vao_main = make_program()

    tex0_res = (float(w), float(h))
    res = (float(w), float(h))

    # --- Pass 0: Structure tensor -> FBO0 ---
    fbo0.use()
    ctx.viewport = (0, 0, w, h)
    tex0.use(location=0)
    set_uniform(prog0, "u_tex0", 0)
    set_uniform(prog0, "u_tex0Resolution", tex0_res)
    set_uniform(prog0, "u_resolution", res)
    vao0.render(moderngl.TRIANGLE_STRIP)

    # --- Pass 1: Kuwahara filter -> FBO1 ---
    fbo1.use()
    ctx.viewport = (0, 0, w, h)
    tex0.use(location=0)
    fbo0_tex.use(location=1)
    set_uniform(prog1, "u_tex0", 0)
    set_uniform(prog1, "u_buffer0", 1)
    set_uniform(prog1, "u_tex0Resolution", tex0_res)
    set_uniform(prog1, "u_resolution", res)
    vao1.render(moderngl.TRIANGLE_STRIP)

    # --- Main pass: Post-processing -> final FBO ---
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

    # Read back and save
    raw = final_fbo.read(components=3)
    out = Image.frombytes("RGB", (w, h), raw).transpose(Image.FLIP_TOP_BOTTOM)
    out.save(output_path)
    print(f"Saved {output_path} ({w}x{h})")


if __name__ == "__main__":
    main()
