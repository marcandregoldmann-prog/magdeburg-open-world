import * as THREE from 'three';
import type { LoadedPBRTextureSet } from '../AssetManager';

export type FacadeStyleProfile = 'gruenderzeit' | 'altstadt' | 'buckau_brick';

export interface FacadeUniforms {
  uNightFactor: { value: number };
}

function cloneScaledTexture(tex: THREE.Texture, repeatMeters: number): THREE.Texture {
  const cloned = tex.clone();
  cloned.wrapS = THREE.RepeatWrapping;
  cloned.wrapT = THREE.RepeatWrapping;
  cloned.repeat.set(1 / repeatMeters, 1 / repeatMeters);
  cloned.needsUpdate = true;
  return cloned;
}

export function createFacadeMaterial(
  profile: FacadeStyleProfile,
  textureSet: LoadedPBRTextureSet,
  sharedUniforms: FacadeUniforms
): THREE.MeshStandardMaterial {
  const map = cloneScaledTexture(textureSet.diffuse, textureSet.repeatMeters);
  const normalMap = cloneScaledTexture(textureSet.normal, textureSet.repeatMeters);
  const roughnessMap = cloneScaledTexture(textureSet.roughness, textureSet.repeatMeters);

  const baseRoughness = profile === 'buckau_brick' ? 0.90 : profile === 'gruenderzeit' ? 0.86 : 0.84;
  const normalScale = profile === 'buckau_brick' ? 0.85 : 0.55;

  const material = new THREE.MeshStandardMaterial({
    name: `Facade_${profile}`,
    map,
    normalMap,
    normalScale: new THREE.Vector2(normalScale, normalScale),
    roughnessMap,
    roughness: baseRoughness,
    metalness: 0.04,
    vertexColors: true,
    envMapIntensity: 1.05,
  });

  const profileId = profile === 'gruenderzeit' ? 1 : profile === 'buckau_brick' ? 2 : 0;

  material.customProgramCacheKey = () => `magdeburg_facade_v1_${profile}`;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNightFactor = sharedUniforms.uNightFactor;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        attribute vec4 aBuildingMeta;
        varying vec4 vBuildingMeta;
        varying vec2 vFacadeUv;
        varying vec3 vFacadeWorldNormal;
        varying vec3 vFacadeViewRay;
        varying vec3 vFacadeViewNormal;
        `
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vBuildingMeta = aBuildingMeta;
        vFacadeUv = uv;
        vec4 wpFacade = modelMatrix * vec4(transformed, 1.0);
        vFacadeWorldNormal = normalize(mat3(modelMatrix) * normal);
        vFacadeViewRay = wpFacade.xyz - cameraPosition;
        vFacadeViewNormal = normalize(normalMatrix * normal);
        `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uNightFactor;
        varying vec4 vBuildingMeta;
        varying vec2 vFacadeUv;
        varying vec3 vFacadeWorldNormal;
        varying vec3 vFacadeViewRay;
        varying vec3 vFacadeViewNormal;

        float facadeHash21(vec2 p) {
          p = fract(p * vec2(234.34, 435.345));
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }

        // Ray-box parallax interior mapping inside a single window cell [0..1]^2
        vec3 evalParallaxInterior(vec2 cellUv, vec2 cellId, float seed, vec3 viewDirTangent, out float litStrength) {
          // Ray starts on window plane z = 0 looking into room z in [-0.85, 0]
          vec3 ro = vec3(cellUv, 0.0);
          vec3 rd = normalize(vec3(viewDirTangent.x, viewDirTangent.y, min(-0.22, -abs(viewDirTangent.z))));
          vec3 safeRd = vec3(
            abs(rd.x) < 1e-4 ? 1e-4 : rd.x,
            abs(rd.y) < 1e-4 ? 1e-4 : rd.y,
            abs(rd.z) < 1e-4 ? -1e-4 : rd.z
          );
          vec3 invRd = 1.0 / safeRd;

          vec3 boxMin = vec3(0.0, 0.0, -0.85);
          vec3 boxMax = vec3(1.0, 1.0, 0.0);
          vec3 tPlane = mix(boxMin, boxMax, step(0.0, safeRd));
          tPlane.z = boxMin.z;

          vec3 t = (tPlane - ro) * invRd;
          float tHit = min(min(t.x, t.y), t.z);
          vec3 hitPos = clamp(ro + rd * tHit, vec3(0.0, 0.0, -0.85), vec3(1.0, 1.0, 0.0));

          // Identify hit interior wall for authentic room depth
          vec3 wallTint = vec3(0.68, 0.65, 0.61);
          if (t.z <= min(t.x, t.y)) {
            float curtain = smoothstep(0.66, 0.86, abs(hitPos.x - 0.5) * 2.0);
            wallTint = mix(vec3(0.62, 0.59, 0.56), vec3(0.76, 0.72, 0.68), curtain);
          } else if (t.y <= t.x) {
            wallTint = rd.y > 0.0 ? vec3(0.84, 0.82, 0.78) : vec3(0.36, 0.30, 0.25);
          } else {
            wallTint = vec3(0.55, 0.52, 0.49);
          }

          // Quantize seed & cellId cleanly so GPU varying interpolation jitter never flips pixels
          float qSeed = floor(seed * 256.0 + 0.5);
          vec2 qCell = floor(cellId + 0.5);
          float h = facadeHash21(qCell + vec2(qSeed * 0.37, qSeed * 0.19));
          float litChance = mix(0.22, 0.66, uNightFactor);
          float isLit = step(1.0 - litChance, h);
          litStrength = isLit * mix(0.40, 1.25, uNightFactor);

          vec3 warmLamp = vec3(1.0, 0.74, 0.42);
          float ceilingGlow = smoothstep(0.30, 1.0, hitPos.y) * 0.45 + 0.55;
          vec3 litColor = wallTint * warmLamp * (0.72 + 0.78 * ceilingGlow);
          // Smooth dark slate interior for unlit daytime windows (no harsh white speckles)
          vec3 darkColor = mix(vec3(0.08, 0.12, 0.17), vec3(0.14, 0.19, 0.25), hitPos.y * 0.5 + 0.5);

          return mix(darkColor, litColor, isLit);
        }
        `
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>

        float facadeGlassMask = 0.0;
        vec3 facadeGlassEmissive = vec3(0.0);

        float isVerticalWall = 1.0 - smoothstep(0.55, 0.85, abs(vFacadeWorldNormal.y));
        if (isVerticalWall > 0.05) {
          float bSeed = vBuildingMeta.x;
          float bStyle = vBuildingMeta.y;
          float floorH = max(2.8, vBuildingMeta.z);
          float totalH = max(floorH, vBuildingMeta.w);
          float camDist = length(vFacadeViewRay);
          float detailFade = 1.0 - smoothstep(26.0, 82.0, camDist);

          float u = vFacadeUv.x;
          float v = vFacadeUv.y;

          // District architectural bay sizing
          float bayW = ${profileId === 1 ? '2.55' : profileId === 2 ? '3.15' : '2.85'};
          float colIdx = floor(u / bayW);
          float colU = fract(u / bayW);

          float groundH = floorH + 0.45;
          bool isGroundFloor = v < groundH;
          float floorIdx = isGroundFloor ? 0.0 : 1.0 + floor((v - groundH) / floorH);
          float rowV = isGroundFloor ? (v / groundH) : fract((v - groundH) / floorH);

          // Prevent windows cutting through the very top cornice band
          float topMask = smoothstep(totalH - 0.35, totalH - 0.75, v);

          // Window opening bounds per floor/style
          float winMinX = isGroundFloor ? 0.14 : (bStyle > 1.5 ? 0.21 : 0.24);
          float winMaxX = 1.0 - winMinX;
          float winMinY = isGroundFloor ? 0.10 : 0.23;
          float winMaxY = isGroundFloor ? 0.84 : 0.80;

          float aaEdge = max(0.015, fwidth(colU) * 1.15);
          float inX = smoothstep(winMinX - aaEdge, winMinX + aaEdge, colU)
                    * (1.0 - smoothstep(winMaxX - aaEdge, winMaxX + aaEdge, colU));
          float aaEdgeY = max(0.015, fwidth(rowV) * 1.15);
          float inY = smoothstep(winMinY - aaEdgeY, winMinY + aaEdgeY, rowV)
                    * (1.0 - smoothstep(winMaxY - aaEdgeY, winMaxY + aaEdgeY, rowV));
          float inOpening = inX * inY * topMask * isVerticalWall;

          // Stone sill & lintel trim around window opening
          float sillBand = step(winMinX - 0.04, colU) * step(colU, winMaxX + 0.04)
                         * step(winMinY - 0.055, rowV) * step(rowV, winMinY) * topMask * isVerticalWall;
          float lintelBand = step(winMinX - 0.03, colU) * step(colU, winMaxX + 0.03)
                           * step(winMaxY, rowV) * step(rowV, winMaxY + 0.065) * topMask * isVerticalWall;
          float trimAlpha = max(sillBand, lintelBand) * (0.35 + 0.65 * detailFade);

          // Subtle horizontal cornice / floor shadow line
          float floorBelt = (1.0 - smoothstep(0.0, 0.06, rowV)) * isVerticalWall * (1.0 - float(isGroundFloor));
          diffuseColor.rgb *= (1.0 - floorBelt * 0.18);

          // Gründerzeit decorative pilasters / plaster rustication on ground floor
          if (${profileId} == 1 && isGroundFloor) {
            float rustication = smoothstep(0.90, 1.0, fract(v * 2.0)) * detailFade;
            diffuseColor.rgb *= (1.0 - rustication * 0.14);
          }

          // Apply sandstone trim tint on lintels/sills
          vec3 trimTint = ${profileId === 2 ? 'vec3(0.66, 0.61, 0.54)' : 'vec3(0.82, 0.76, 0.66)'};
          diffuseColor.rgb = mix(diffuseColor.rgb, trimTint, trimAlpha * 0.62);

          if (inOpening > 0.05) {
            vec2 winUv = clamp(vec2(
              (colU - winMinX) / (winMaxX - winMinX),
              (rowV - winMinY) / (winMaxY - winMinY)
            ), 0.0, 1.0);

            // Outer frame & distance-faded inner mullions (prevents subpixel aliasing at distance)
            float borderDist = min(min(winUv.x, 1.0 - winUv.x), min(winUv.y, 1.0 - winUv.y));
            float outerFrame = 1.0 - smoothstep(0.05, 0.09, borderDist);
            float vMullion = (1.0 - smoothstep(0.018, 0.045, abs(winUv.x - 0.5))) * detailFade;
            float hTransom = (1.0 - smoothstep(0.020, 0.048, abs(winUv.y - 0.64))) * detailFade;
            float frameMask = clamp(max(outerFrame, max(vMullion, hTransom)), 0.0, 1.0);

            // Warm bronze/charcoal frames look clean & modern; outer frame softly highlights Gründerzeit
            vec3 frameColor = ${profileId === 1 ? 'vec3(0.42, 0.39, 0.35)' : 'vec3(0.18, 0.20, 0.23)'};

            vec3 N = normalize(vFacadeWorldNormal);
            vec3 upVec = abs(N.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);
            vec3 T = normalize(cross(upVec, N));
            vec3 B = cross(N, T);
            vec3 V = normalize(vFacadeViewRay);
            vec3 viewTan = vec3(dot(V, T), dot(V, B), dot(V, N));

            float litStr = 0.0;
            vec3 roomCol = evalParallaxInterior(winUv, vec2(colIdx, floorIdx), bSeed, viewTan, litStr);

            float ndv = clamp(abs(dot(N, -V)), 0.0, 1.0);
            float fresnel = pow(1.0 - ndv, 3.0);
            vec3 glassColor = mix(roomCol * vec3(0.75, 0.82, 0.88), vec3(0.55, 0.66, 0.78), fresnel * 0.38);

            vec3 winSurface = mix(glassColor, frameColor, frameMask);
            diffuseColor.rgb = mix(diffuseColor.rgb, winSurface, inOpening);
            facadeGlassMask = inOpening * (1.0 - frameMask) * isVerticalWall;
            facadeGlassEmissive = roomCol * litStr * inOpening * (1.0 - frameMask) * 0.88;
          }
        }
        `
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        #include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.07, facadeGlassMask);
        `
      )
      .replace(
        '#include <metalnessmap_fragment>',
        /* glsl */ `
        #include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.45, facadeGlassMask);
        `
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        #include <normal_fragment_maps>
        normal = normalize(mix(normal, normalize(vFacadeViewNormal), facadeGlassMask * 0.95));
        `
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        #include <emissivemap_fragment>
        totalEmissiveRadiance += facadeGlassEmissive;
        `
      );
  };

  return material;
}
