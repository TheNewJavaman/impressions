# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Project Does

Impressionist painting filter: takes a photo, outputs an oil-painting-style image using GPU shaders. Python + ModernGL headless renderer with a 3-pass GLSL pipeline.

## Commands

```bash
impressions <image> [output.png] [--strength 0.0-1.0]   # Render (auto-selects best GPU)
uv tool install -e .                                      # Install in dev/editable mode
uv add <package>                                          # Add a dependency
```

`--strength` controls the effect blend: 0.0 = original image, 1.0 = full effect (default).

Input/output format is auto-detected by extension: `.bin` uses raw binary format (8-byte header + RGB bytes), everything else uses PIL (PNG, JPEG, PPM, etc.).

There are no tests. Verification is visual — inspect `output.png` after rendering.

## Architecture

### Render Pipeline (`render.py`)

Simple `render()` function that compiles `shader.frag` three times with different `#define`s. Uses 3-component (RGB) input textures. Multi-pass FBO pipeline:

1. **Pass 0 (`#define BUFFER_0`)** → FBO0 (float32): Structure tensor — computes per-pixel edge orientation (cos/sin of angle) and anisotropy from luminance gradients.
2. **Pass 1 (`#define BUFFER_1`)** → FBO1 (float32): Anisotropic Kuwahara filter — edge-aware smoothing using 8-sector elliptical sampling. Reads `u_tex0` (input image) + `u_buffer0` (orientation from Pass 0).
3. **Main pass (no define)** → final FBO (uint8): Post-processing — brush stroke texture, palette shift, broken color jitter, canvas texture, 3D impasto lighting. Reads `u_buffer0` + `u_buffer1` + `u_tex0` (for strength blend).

Passes 0 and 1 always run at full strength. The `u_strength` blend happens at the end of the main pass.

### Shader (`shader.frag`)

Single GLSL file with `#ifdef BUFFER_0` / `#elif defined(BUFFER_1)` / `#else` sections for each pass. All three passes share the same uniforms/helpers but execute different logic.

Key uniforms: `u_tex0` (input image), `u_buffer0`/`u_buffer1` (intermediate FBOs), `u_tex0Resolution`, `u_resolution`, `u_strength`.

### GPU Selection (`render.py`)

`create_context()` enumerates EGL devices and picks the most capable GPU (prefers discrete NVIDIA > discrete AMD > integrated). No environment variables needed.

## Working with the Shader

- The shader is the primary file you'll edit. Changes are purely in GLSL — no Python changes needed for visual tweaks.
- Use `tacos.png` (2142x2856) for testing.
- Intermediate FBOs use `dtype="f4"` — values in `u_buffer0`/`u_buffer1` are float, not clamped to [0,1] unless the shader does so explicitly.
- Structure tensor values in `u_buffer0` are packed: `R = cos(angle)*0.5+0.5`, `G = sin(angle)*0.5+0.5`, `B = anisotropy`.
- Main pass binds `u_tex0` at texture unit 2 (units 0/1 are `u_buffer0`/`u_buffer1`).
