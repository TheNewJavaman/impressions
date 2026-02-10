# Impressions

GPU-accelerated impressionist painting filter. Takes a photograph and produces an oil-painting-style image using a multi-pass GLSL shader pipeline rendered headlessly via Python + ModernGL.

The pipeline computes a structure tensor for edge orientation, applies an anisotropic Kuwahara filter for edge-aware smoothing, then adds brush stroke texture, 3D impasto lighting, broken color, canvas weave, and warm/cool palette shifts.

Shoutout [Guisados](https://www.guisados.la/) in LA for the best tacos I've ever had:

| Original | Impressionist |
|----------|---------------|
| <img src="tacos.png" width="400"> | <img src="tacos-output.png" width="400"> |

## Usage

```bash
impressions <input> [output.png] [--strength 0.0-1.0]
```

`--strength` blends between the original image (0.0) and the full effect (1.0, default).

## Setup

Requires Python 3.12+ and [uv](https://docs.astral.sh/uv/).

```bash
# Install system-wide (editable — changes to shader.frag take effect immediately)
uv tool install -e .
```

On hybrid GPU laptops, the renderer automatically selects the most capable GPU (prefers discrete NVIDIA/AMD over integrated Intel) via EGL device enumeration.

## License

Apache 2.0 — see [LICENSE](LICENSE).
