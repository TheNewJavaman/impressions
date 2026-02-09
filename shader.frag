#version 430

#ifdef GL_ES
precision mediump float;
#endif

uniform sampler2D u_buffer0;
uniform sampler2D u_buffer1;

uniform sampler2D u_tex0;
uniform vec2 u_tex0Resolution;

uniform vec2 u_resolution;
uniform float u_strength;  // 0.0 = original image, 1.0 = full effect

out vec4 fragColor;

// -------------------------------------------------------
// Helpers
// -------------------------------------------------------
vec3 rgb2hsv(vec3 c) {
    vec4 K = vec4(0.0, -1.0/3.0, 2.0/3.0, -1.0);
    vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
    vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
    float d = q.x - min(q.w, q.y);
    float e = 1.0e-10;
    return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}

vec3 hsv2rgb(vec3 c) {
    vec4 K = vec4(1.0, 2.0/3.0, 1.0/3.0, 3.0);
    vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
    return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float hash2(vec2 p) {
    return fract(sin(dot(p, vec2(269.5, 183.3))) * 43758.5453123);
}

// Value noise with smooth interpolation
float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

// Fractal Brownian motion noise
float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    vec2 shift = vec2(100.0);
    for (int i = 0; i < 4; i++) {
        v += a * valueNoise(p);
        p = p * 2.0 + shift;
        a *= 0.5;
    }
    return v;
}

void main() {
    vec3 color;
    vec2 st = gl_FragCoord.xy / u_resolution.xy;

#ifdef BUFFER_0
    // =======================================================
    // PASS 0 -- Structure tensor
    // Output: R = cos(angle), G = sin(angle), B = anisotropy
    // =======================================================
    vec2 texel = 1.0 / u_tex0Resolution;

    float Sx = 0.0, Sy = 0.0, Sxy = 0.0;
    const int SMOOTH_R = 5;
    for (int j = -SMOOTH_R; j <= SMOOTH_R; j++) {
        for (int i = -SMOOTH_R; i <= SMOOTH_R; i++) {
            vec2 off = vec2(float(i), float(j)) * texel;
            float gx = dot(texture(u_tex0, st + off + vec2(texel.x, 0.0)).rgb, vec3(0.2126, 0.7152, 0.0722))
                      - dot(texture(u_tex0, st + off - vec2(texel.x, 0.0)).rgb, vec3(0.2126, 0.7152, 0.0722));
            float gy = dot(texture(u_tex0, st + off + vec2(0.0, texel.y)).rgb, vec3(0.2126, 0.7152, 0.0722))
                      - dot(texture(u_tex0, st + off - vec2(0.0, texel.y)).rgb, vec3(0.2126, 0.7152, 0.0722));
            float w = exp(-0.5 * float(i*i + j*j) / float(SMOOTH_R));
            Sx  += w * gx * gx;
            Sy  += w * gy * gy;
            Sxy += w * gx * gy;
        }
    }
    float angle = 0.5 * atan(2.0 * Sxy, Sx - Sy);
    float anisotropy = sqrt((Sx - Sy) * (Sx - Sy) + 4.0 * Sxy * Sxy) / (Sx + Sy + 1e-10);

    // Pack into [0,1] range for storage
    color = vec3(cos(angle) * 0.5 + 0.5,
                 sin(angle) * 0.5 + 0.5,
                 anisotropy);

#elif defined(BUFFER_1)
    // =======================================================
    // PASS 1 -- Anisotropic Kuwahara filter
    // Reads orientation from u_buffer0, colors from u_tex0
    // =======================================================
    vec2 texel = 1.0 / u_tex0Resolution;

    // Unpack structure tensor
    vec3 tensor = texture(u_buffer0, st).rgb;
    float cosA = tensor.r * 2.0 - 1.0;
    float sinA = tensor.g * 2.0 - 1.0;
    float anisotropy = tensor.b;

    mat2 rot = mat2(cosA, -sinA, sinA, cosA);

    const int RADIUS = 20;
    const int N_SECTORS = 8;
    float sectorAngle = 6.2831853 / float(N_SECTORS);

    float a = float(RADIUS) * clamp(1.0 + anisotropy, 1.0, 2.0);
    float b = float(RADIUS) / clamp(1.0 + anisotropy, 1.0, 2.0);

    vec3 bestMean = vec3(0.0);
    float bestVar = 1e10;

    for (int s = 0; s < N_SECTORS; s++) {
        float angStart = float(s) * sectorAngle;
        float angEnd = angStart + sectorAngle;

        vec3 sum = vec3(0.0);
        vec3 sumSq = vec3(0.0);
        float count = 0.0;

        for (int j = -RADIUS; j <= RADIUS; j++) {
            for (int i = -RADIUS; i <= RADIUS; i++) {
                vec2 p = vec2(float(i), float(j));
                vec2 rp = rot * p;
                if ((rp.x * rp.x) / (a * a) + (rp.y * rp.y) / (b * b) > 1.0)
                    continue;

                float ang = mod(atan(p.y, p.x) + 3.14159265, 6.2831853);
                if (ang < angStart || ang >= angEnd)
                    continue;

                vec3 c = texture(u_tex0, st + p * texel).rgb;
                sum += c;
                sumSq += c * c;
                count += 1.0;
            }
        }

        if (count > 0.0) {
            vec3 mean = sum / count;
            vec3 variance = sumSq / count - mean * mean;
            float totalVar = dot(variance, vec3(1.0));
            if (totalVar < bestVar) {
                bestVar = totalVar;
                bestMean = mean;
            }
        }
    }
    color = bestMean;

#else
    // =======================================================
    // MAIN PASS -- Post-processing (Impressionist effects)
    // Reads u_buffer0 (orientation), u_buffer1 (Kuwahara)
    // =======================================================
    // Unpack structure tensor
    vec3 tensor = texture(u_buffer0, st).rgb;
    float cosA = tensor.r * 2.0 - 1.0;
    float sinA = tensor.g * 2.0 - 1.0;
    float localAngle = atan(sinA, cosA);
    float anisotropy = tensor.b;

    // --- 1. Brush stroke texture ---
    vec2 pixelCoord = gl_FragCoord.xy;
    vec2 texelSize = 1.0 / u_resolution;
    mat2 brushRot = mat2(cos(localAngle), -sin(localAngle),
                         sin(localAngle),  cos(localAngle));
    vec2 rotUV = brushRot * pixelCoord;

    // --- Primary strokes (follow edge orientation) ---
    float strokeWidth = mix(6.0, 14.0, 1.0 - anisotropy);

    float strokePos = rotUV.y / strokeWidth;
    // Wobble stroke boundaries with noise for organic feel
    float strokeNoise = valueNoise(vec2(floor(strokePos), rotUV.x * 0.012)) * 0.5;
    strokePos += strokeNoise;

    float strokeFrac = fract(strokePos);
    float strokeId = floor(strokePos);

    // Each stroke quantizes UV perpendicular to stroke direction,
    // creating flat color bands that look like individual paint strokes
    float quantizedY = (strokeId + 0.5) * strokeWidth;
    vec2 quantizedRotUV = vec2(rotUV.x, quantizedY);
    // Also quantize along stroke direction into dab-length segments
    float dabLength = mix(25.0, 60.0, hash(vec2(strokeId * 7.1, 0.0)));
    float dabId = floor(rotUV.x / dabLength);
    float dabFrac = fract(rotUV.x / dabLength);
    quantizedRotUV.x = (dabId + 0.5) * dabLength;

    // Transform quantized coords back to screen space
    mat2 invBrushRot = mat2(cos(localAngle), sin(localAngle),
                            -sin(localAngle), cos(localAngle));
    vec2 dabCenterPx = invBrushRot * quantizedRotUV;
    vec2 dabCenterUV = dabCenterPx / u_resolution;
    // Sample the Kuwahara buffer at the original position
    vec3 kuwaharaOrig = texture(u_buffer1, st).rgb;
    // Also sample at the dab center for the quantized/dab effect
    vec3 kuwaharaDab = texture(u_buffer1, clamp(dabCenterUV, 0.0, 1.0)).rgb;
    // Adapt dab blend: stronger in bright/textured areas, weaker in very dark areas
    float origLum = dot(kuwaharaOrig, vec3(0.2126, 0.7152, 0.0722));
    // Base blend from anisotropy, but also allow flat bright areas (paper) to show dabs
    float dabBlend = mix(0.30, 0.60, anisotropy);
    dabBlend = max(dabBlend, smoothstep(0.3, 0.7, origLum) * 0.40);  // bright areas get dab treatment too
    dabBlend *= smoothstep(0.03, 0.20, origLum);  // suppress in very dark areas
    vec3 kuwahara = mix(kuwaharaOrig, kuwaharaDab, dabBlend);

    // Paint ridge at stroke edges
    float edgeDist = min(strokeFrac, 1.0 - strokeFrac);
    float paintRidge = smoothstep(0.10, 0.0, edgeDist);
    // Also add ridge at dab ends (along-stroke boundaries)
    float dabEdgeDist = min(dabFrac, 1.0 - dabFrac);
    float dabRidge = smoothstep(0.06, 0.0, dabEdgeDist);
    // Combined ridge effect
    float ridgeAmount = max(paintRidge, dabRidge * 0.7);

    // Dark gap between strokes
    float strokeGap = smoothstep(0.025, 0.0, edgeDist);

    // Bristle marks within each stroke
    float bristlePhase = hash(vec2(strokeId, dabId));
    float bristleFreq = mix(2.0, 5.0, bristlePhase);
    float bristle = sin(rotUV.y * bristleFreq + strokeId * 17.3 + dabId * 5.7);
    bristle *= (0.5 + 0.5 * valueNoise(rotUV * 0.06 + vec2(strokeId * 7.1)));
    float bristleEffect = bristle * mix(0.03, 0.09, anisotropy);

    // Per-dab pressure variation
    float pressure = hash(vec2(strokeId * 3.7, dabId * 2.1));
    pressure = smoothstep(0.1, 0.9, pressure);

    // Per-dab color temperature (impressionist broken color)
    float dabTemp = hash(vec2(strokeId * 1.3, dabId * 4.7)) - 0.5;

    // Combine stroke modulation
    float strokeMod = 1.0 + bristleEffect * pressure;
    strokeMod += ridgeAmount * 0.14;
    strokeMod -= strokeGap * 0.08;  // reduced: 3D ridge lighting now handles stroke separation
    color = kuwahara * strokeMod;

    // Per-dab warm/cool tint
    vec3 warmTint = vec3(1.05, 1.01, 0.95);
    vec3 coolTint = vec3(0.95, 1.0, 1.06);
    vec3 dabTint = mix(coolTint, warmTint, dabTemp + 0.5);
    color *= mix(vec3(1.0), dabTint, 0.45 * pressure);

    // --- 2. Palette shift -- warm lights, cool shadows ---
    vec3 hsv = rgb2hsv(color);
    float lum = hsv.z;

    // Impressionist hue shift: warm highlights, chromatic (blue-violet) shadows
    float warmShift = smoothstep(0.35, 0.85, lum) * 0.018;  // warm push in lights
    float coolShift = smoothstep(0.45, 0.08, lum) * 0.028;  // stronger cool push in shadows
    hsv.x = fract(hsv.x + warmShift - coolShift);

    // Chromatic shadows: boost saturation in shadows (impressionists saw color in shadows)
    float shadowSatBoost = smoothstep(0.4, 0.08, lum) * 0.15;
    hsv.y = min(hsv.y + shadowSatBoost, 1.0);

    // Impressionist saturation boost -- vivid but not garish
    hsv.y = min(hsv.y * 1.32, 1.0);

    // Gentle value contrast for luminosity
    hsv.z = pow(hsv.z, 0.95);

    color = hsv2rgb(hsv);

    // --- 3. Broken color (smooth noise-based hue jitter) ---
    // Impressionists placed small dabs of varying hue side-by-side
    // Use smooth FBM noise at multiple scales to avoid grid artifacts
    vec2 noiseCoord = pixelCoord / 12.0;

    // Rotate noise sampling by local brush angle for stroke-aligned variation
    vec2 rotNoiseCoord = brushRot * noiseCoord;

    float hueNoise = fbm(rotNoiseCoord * 0.8);
    float satNoise = fbm(rotNoiseCoord * 0.8 + vec2(137.0, 259.0));
    float valNoise = fbm(rotNoiseCoord * 0.8 + vec2(311.0, 47.0));

    hsv = rgb2hsv(color);
    hsv.x = fract(hsv.x + (hueNoise - 0.5) * 0.12);   // visible hue shimmer
    hsv.y = clamp(hsv.y + (satNoise - 0.5) * 0.10, 0.0, 1.0);  // saturation jitter
    hsv.z = clamp(hsv.z + (valNoise - 0.5) * 0.07, 0.0, 1.0);  // value jitter
    color = hsv2rgb(hsv);

    // --- 4. Canvas texture and impasto ---
    // Realistic woven canvas: linen-style weave at high frequency
    float weaveX = sin(pixelCoord.x * 2.8) * 0.5 + 0.5;  // warp threads
    float weaveY = sin(pixelCoord.y * 2.8) * 0.5 + 0.5;  // weft threads
    // Cross-weave: threads go over/under each other
    float weavePattern = weaveX * weaveY + (1.0 - weaveX) * (1.0 - weaveY);
    weavePattern = weavePattern * 0.6 + 0.4;  // normalize range
    // Add slight diagonal variation for linen-like irregularity
    float weaveNoise = valueNoise(pixelCoord * 0.3) * 0.3;
    float canvas = (weavePattern - 0.5 + weaveNoise) * 0.035;

    // Impasto effect: highlights get additional thickness/brightness
    // Reduced from original since the 3D impasto lighting (section 5)
    // now handles most of the sculptural paint effect via specular highlights.
    float lumForImpasto = dot(color, vec3(0.2126, 0.7152, 0.0722));

    // Canvas visibility will be applied after 3D lighting (section 5)
    // so shadow sides of ridges reveal more canvas texture.

    // --- 5. 3D impasto edge lighting ---
    // Simulate the physical height of thick paint ridges that catch light
    // on one side and cast shadow on the other -- like real oil impasto.

    // Step A: Build a paint-height field.
    // Use a wider sampling radius (3px) to capture broad paint boundaries.
    vec2 texel = 1.0 / u_resolution;
    float sampleR = 3.0;  // pixels -- wider = broader ridges
    vec2 dx = vec2(texel.x * sampleR, 0.0);
    vec2 dy = vec2(0.0, texel.y * sampleR);

    // Sample luminance at 8 neighbors (Sobel kernel, wider spacing)
    float hTL = dot(texture(u_buffer1, st - dx + dy).rgb, vec3(0.2126, 0.7152, 0.0722));
    float hTC = dot(texture(u_buffer1, st      + dy).rgb, vec3(0.2126, 0.7152, 0.0722));
    float hTR = dot(texture(u_buffer1, st + dx + dy).rgb, vec3(0.2126, 0.7152, 0.0722));
    float hML = dot(texture(u_buffer1, st - dx     ).rgb, vec3(0.2126, 0.7152, 0.0722));
    float hMR = dot(texture(u_buffer1, st + dx     ).rgb, vec3(0.2126, 0.7152, 0.0722));
    float hBL = dot(texture(u_buffer1, st - dx - dy).rgb, vec3(0.2126, 0.7152, 0.0722));
    float hBC = dot(texture(u_buffer1, st      - dy).rgb, vec3(0.2126, 0.7152, 0.0722));
    float hBR = dot(texture(u_buffer1, st + dx - dy).rgb, vec3(0.2126, 0.7152, 0.0722));

    // Sobel gradients of luminance (= slope of the paint surface)
    float heightGradX = -hTL - 2.0*hML - hBL + hTR + 2.0*hMR + hBR;
    float heightGradY = -hBL - 2.0*hBC - hBR + hTL + 2.0*hTC + hTR;

    // Edge magnitude (tells us where paint ridges exist)
    float edgeMag = length(vec2(heightGradX, heightGradY));

    // Local contrast: max-min of the 8 Sobel neighbor luminances.
    // Smooth areas (paper) have very low contrast; textured areas (food) have high.
    // This gates the impasto effect so it stays quiet on flat surfaces.
    float hCenter = dot(texture(u_buffer1, st).rgb, vec3(0.2126, 0.7152, 0.0722));
    float lumMin = min(hCenter, min(min(min(hTL, hTC), min(hTR, hML)),
                                    min(min(hMR, hBL), min(hBC, hBR))));
    float lumMax = max(hCenter, max(max(max(hTL, hTC), max(hTR, hML)),
                                    max(max(hMR, hBL), max(hBC, hBR))));
    float localContrast = lumMax - lumMin;
    // Ramp: 0 in very smooth areas, 1 where there's real structure.
    // Use both local contrast AND anisotropy for robust detection.
    // Paper: low contrast AND low anisotropy (uniform white surface).
    // Textured food: high contrast OR high anisotropy (strong edges).
    float contrastRamp = smoothstep(0.05, 0.18, localContrast);
    float anisotropyRamp = smoothstep(0.10, 0.40, anisotropy);
    // Combine: need either strong contrast or strong anisotropy for impasto.
    // Using max ensures textured areas with strong edges get full effect.
    float contrastGateLinear = max(contrastRamp, anisotropyRamp * 0.75);
    // Square the gate for aggressive falloff near zero: borderline areas
    // (paper wrinkles with small but nonzero contrast) get pushed much closer to 0,
    // while fully textured areas (gate ~1.0) remain near 1.0.
    float contrastGate = contrastGateLinear * contrastGateLinear;

    // Step B: Combine image-edge gradients with stroke-structure ridges.
    // Stroke ridges: paint piles up at the edges of each brush stroke.
    // Perpendicular gradient flips sign across the stroke center.
    float ridgeSide = (strokeFrac < 0.5) ? -1.0 : 1.0;
    float ridgeGradPerp = ridgeSide * ridgeAmount * 0.6;
    // Dab-end ridges also contribute
    float dabRidgeSide = (dabFrac < 0.5) ? -1.0 : 1.0;
    float dabRidgeGrad = dabRidgeSide * dabRidge * 0.3;
    // Transform stroke-local gradients back to screen space
    vec2 strokeGradLocal = vec2(dabRidgeGrad, ridgeGradPerp);
    vec2 strokeGradScreen = invBrushRot * strokeGradLocal;

    // Total height gradient: image edges (amplified) + stroke structure.
    // Gate BOTH contributions by local contrast so smooth areas
    // (paper, flat backgrounds) don't get noisy ridge artifacts.
    // Stroke ridges keep a small residual presence for subtle painterly feel.
    float heightScale = 6.0;  // amplify the Sobel signal for visible relief
    float strokeGradGate = mix(0.05, 1.0, contrastGate);  // stroke ridges nearly vanish on smooth areas
    float totalGradX = heightGradX * heightScale * contrastGate + strokeGradScreen.x * strokeGradGate;
    float totalGradY = heightGradY * heightScale * contrastGate + strokeGradScreen.y * strokeGradGate;

    // Step C: Compute surface normal from height gradient.
    // N = normalize(-dH/dx, -dH/dy, z_scale)
    // Smaller z_scale = steeper perceived ridges (more dramatic lighting).
    // Adaptive: raise zScale in smooth areas to flatten the surface normal
    // toward the viewer, suppressing any residual lighting noise.
    float zScale = mix(1.5, 0.25, contrastGate);  // smooth: 1.5 (flat), textured: 0.25 (dramatic)
    vec3 surfaceNormal = normalize(vec3(-totalGradX, -totalGradY, zScale));

    // Step D: Light from upper-left (mimics gallery side-lighting on canvas).
    vec3 lightDir = normalize(vec3(-0.45, 0.55, 0.7));

    // Diffuse: half-Lambert for softer shadow falloff (avoids harsh terminator)
    float NdotL = dot(surfaceNormal, lightDir);
    float diffuse = NdotL * 0.5 + 0.5;  // remap -1..1 to 0..1

    // Specular: broad waxy sheen of oil paint, not mirror-sharp
    vec3 viewDir = vec3(0.0, 0.0, 1.0);
    vec3 halfVec = normalize(lightDir + viewDir);
    float specular = pow(max(dot(surfaceNormal, halfVec), 0.0), 16.0);

    // Step E: Determine where ridges are prominent.
    // ridgePresence is high at image edges AND at stroke boundaries.
    // Gate by local contrast: smooth areas (paper) get minimal ridge presence.
    float edgeRidge = smoothstep(0.02, 0.15, edgeMag) * contrastGate;
    float strokeRidge = ridgeAmount;
    // Stroke ridges are gated: keep only a trace on smooth surfaces,
    // full strength where there's real structure.
    float strokeRidgeGated = strokeRidge * mix(0.05, 1.0, contrastGate);
    float ridgePresence = clamp(edgeRidge * 0.85 + strokeRidgeGated * 0.75, 0.0, 1.0);

    // Step F: Apply lighting. Highlights pop outward, shadows recede.
    // Diffuse shading creates the 3D relief of paint on canvas.
    float shadowDepth  = 0.68;  // shadow side of ridges
    float highlightLift = 1.20; // lit side of ridges
    float litBrightness = mix(shadowDepth, highlightLift, diffuse);
    float impastoLight = mix(1.0, litBrightness, ridgePresence);
    color *= impastoLight;

    // Additive specular highlight: warm-tinted glint on peak of paint ridges
    // (oil paint catches warm gallery light on its raised surfaces)
    // Reduce specular in very bright areas (paper) to avoid blown-out highlights
    float specDampen = 1.0 - smoothstep(0.75, 0.95, lumForImpasto) * 0.6;
    vec3 specularColor = vec3(1.0, 0.95, 0.85) * specular * 0.40 * ridgePresence * specDampen;
    color += specularColor;

    // Canvas texture: applied after 3D lighting so shadow sides show more canvas
    // Paint is thinner in shadows and at ridge valleys, revealing the linen weave
    float paintThickness = smoothstep(0.1, 0.6, lumForImpasto);
    float flatness = 1.0 - anisotropy;
    float shadowSide = 1.0 - smoothstep(0.85, 1.05, impastoLight);  // more canvas in shadows
    float canvasVisibility = mix(0.8, 0.25, paintThickness) * (0.7 + 0.3 * flatness);
    canvasVisibility *= (0.6 + 0.4 * shadowSide);  // boost in shadow areas of ridges
    color *= (1.0 + canvas * canvasVisibility);

    // --- 6. Warm oil-painting glaze ---
    // Subtle warm toning like aged linseed oil -- gives a unified golden quality
    vec3 glazeColor = vec3(1.02, 1.005, 0.97);  // very slight warm shift
    color *= glazeColor;

    // --- 7. Subtle vignette ---
    // Darken corners gently, like a framed painting under gallery lighting
    vec2 vigUV = st - 0.5;
    float vigDist = length(vigUV);
    float vignette = smoothstep(0.75, 0.35, vigDist);
    color *= mix(0.88, 1.0, vignette);

    // Clamp final output
    color = clamp(color, 0.0, 1.0);

    // Mix with original image based on strength
    vec3 original = texture(u_tex0, st).rgb;
    color = mix(original, color, u_strength);
#endif

    fragColor = vec4(color, 1);
}
