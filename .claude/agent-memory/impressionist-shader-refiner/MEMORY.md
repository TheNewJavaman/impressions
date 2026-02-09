# Impressionist Shader Refiner - Memory

## Key Techniques That Work

### Dab UV Quantization (Most Impactful Technique)
- Quantize the Kuwahara buffer sampling UV to per-stroke/per-dab centers
- Creates visible color discontinuities at stroke boundaries, like real paint dabs
- Use adaptive blend: stronger in bright/textured areas, suppress in very dark areas
- Formula: `mix(kuwaharaOrig, kuwaharaDab, dabBlend)` where dabBlend varies 0.3-0.6
- Both perpendicular (strokeId) and along-stroke (dabId) quantization needed for 2D dabs

### Broken Color via FBM Noise (Not Cell Noise)
- Cell-based noise (floor/fract) creates visible grid/mosaic artifacts -- NEVER use it
- Use FBM (fractal Brownian motion) with smooth valueNoise for hue/sat/val jitter
- Rotate noise sampling by local brush angle for stroke-aligned variation
- Good hue jitter range: 0.10-0.12 (visible shimmer without chaos)

### Chromatic Shadows
- Impressionists saw blue/purple in shadows, not just darkness
- Cool hue shift (0.025-0.03) in shadows + saturation boost (0.15) in dark areas
- Much more convincing than just darkening

### Palette Shift Pitfall
- Original code used target-hue interpolation (`mix(0.62, 0.08, ...)`), caused green cast
- Additive shifts preserve original hues: `hsv.x += warmShift - coolShift`
- Keep shift magnitudes small (0.015-0.03) to avoid color cast

### Canvas Texture
- Canvas shows through more in thin paint (dark areas) and flat areas (low anisotropy)
- Use `canvasVisibility = mix(high, low, paintThickness) * (0.7 + 0.3 * flatness)`
- Weave frequency ~2.8 works well for the image resolution range

### 3D Impasto Edge Lighting (Replaced Flat Edge Darkening)
- Old approach: Sobel edge magnitude * darkening factor = flat 2D outlines on paper
- New approach: treat luminance gradients as a height field, compute surface normals, light with side-lighting
- Key parameters that work: sampleR=3px, heightScale=6.0, zScale=0.25 (textured), 1.5 (smooth)
- Half-Lambert diffuse (NdotL*0.5+0.5) avoids harsh terminator on ridges
- Specular exponent 16 for broad waxy oil-paint sheen (not 40 which is too tight)
- Warm-tinted additive specular: vec3(1.0, 0.95, 0.85) * 0.40 for golden highlight glint
- Combine Sobel image-edge gradients WITH stroke-structure ridge gradients (ridgeSide * ridgeAmount)
- Transform stroke-local ridge gradients to screen space via invBrushRot
- Shadow/highlight range: mix(0.68, 1.20, diffuse) for visible but not garish relief
- Dampen specular in very bright areas (paper) to avoid blown-out highlights
- Canvas texture should be applied AFTER 3D lighting so shadow sides show more weave
- Removed old flat additive impasto (color += impasto) since 3D lighting handles it better
- Reduced strokeGap darkening (0.08 vs 0.20) since 3D ridge shadows create separation

### Local Contrast Gating for Impasto (Critical for Smooth Areas)
- Problem: 3D impasto amplifies tiny luminance gradients on smooth flat surfaces (paper, backgrounds)
- Solution: multi-layered gating by local contrast, applied to ALL impasto components
- Local contrast = max-min of 9 Sobel neighbor luminances (center + 8 around, FREE from existing samples)
- Three-pronged gate:
  1. Gate Sobel height gradients by contrastGate (image-edge contribution)
  2. Gate stroke-structure gradients by strokeGradGate = mix(0.05, 1.0, contrastGate)
  3. Adaptive zScale: mix(1.5, 0.25, contrastGate) -- smooth areas get flat normals
- contrastGate combines contrastRamp and anisotropyRamp, then SQUARES the result
- Squaring is key: pushes borderline values (0.3 -> 0.09) close to zero while keeping high values near 1.0
- Thresholds: contrastRamp = smoothstep(0.05, 0.18, localContrast), anisotropyRamp = smoothstep(0.10, 0.40, anisotropy)
- ridgePresence also gated: edgeRidge * contrastGate, strokeRidge * mix(0.05, 1.0, contrastGate)
- Result: paper/smooth surfaces are clean; textured food retains full 3D impasto

## Effective Parameter Ranges (for tacos_half.png, 2142x2856)
- Stroke width: 6-14px (smaller in detailed areas, larger in flat)
- Dab length: 25-60px (random per stroke)
- Saturation boost: 1.32x
- Warm glaze: vec3(1.02, 1.005, 0.97)
- Vignette: smoothstep(0.75, 0.35, vigDist), mix(0.88, 1.0, vignette)
- 3D impasto: sampleR=3, heightScale=6, zScale=0.25(textured)/1.5(smooth), shadow=0.68, highlight=1.20
- Contrast gate: smoothstep(0.05, 0.18, localContrast), squared, combined with anisotropyRamp

## Architecture Notes
- 3-pass pipeline: structure tensor -> Kuwahara filter -> post-processing
- All impressionist effects are in the main pass (post-processing)
- Structure tensor gives edge orientation (angle) and anisotropy per pixel
- Kuwahara RADIUS=20 with 8 sectors -- this is the heavy computation
- Post-processing modulates brightness AND shifts UV sampling for dab effect

## What Did NOT Work
- Pure brightness modulation on smooth Kuwahara output -- too subtle, looks like watercolor
- Cell-based broken color -- creates visible grid/mosaic pattern
- Target-hue interpolation for palette shift -- causes color cast
- Small (3px) random UV offsets per stroke -- too subtle to see
- Very high dabBlend in dark areas -- causes banding
- Flat edge darkening (edgeMag * strength) -- looks like 2D outlines drawn on paper, not paint
- Sobel gradient divided by 8.0 with heightScale=6.0 is too weak -- use undivided Sobel * 6.0
- zScale=0.4 is too flat, specular exponent=40 too tight -- effect is invisible
- Ungated impasto on smooth areas: tiny Kuwahara luminance gradients get amplified into visible noise
- Linear contrastGate (not squared) still lets borderline areas through -- squaring is needed for clean paper
- Low strokeGradGate min (0.12) still passes visible stroke ridges on paper -- use 0.05

## Detailed Notes
- See [techniques.md](techniques.md) for detailed technique breakdowns
