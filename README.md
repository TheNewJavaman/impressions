# Impressions

GPU-accelerated impressionist painting filter. Takes a photograph and produces an oil-painting-style image using a multi-pass GLSL shader pipeline rendered headlessly via Python + ModernGL.

The pipeline computes a structure tensor for edge orientation, applies an anisotropic Kuwahara filter for edge-aware smoothing, then adds brush stroke texture, 3D impasto lighting, broken color, canvas weave, and warm/cool palette shifts.

## Usage

```bash
./render.sh <input> [output.png] [--strength 0.0-1.0]
```

`--strength` blends between the original image (0.0) and the full effect (1.0, default).

## Setup

Requires Python 3.12+ and [uv](https://docs.astral.sh/uv/). Dependencies are installed automatically on first run.

```bash
uv sync
```

An NVIDIA GPU is recommended. `render.sh` sets PRIME offload environment variables for hybrid laptop configurations (integrated + discrete GPU).

## License

Apache 2.0 — see [LICENSE](LICENSE).
