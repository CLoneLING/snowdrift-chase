// 地面积雪 / 路面 Shader（霓虹光池 + 湿路反射 + 雾）
import * as THREE from 'three';

export const MAX_LIGHTS = 56;

const NOISE = /* glsl */`
float hash21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f*f*(3.0-2.0*f);
  float a = hash21(i), b = hash21(i+vec2(1,0)), c = hash21(i+vec2(0,1)), d = hash21(i+vec2(1,1));
  return mix(mix(a,b,u.x), mix(c,d,u.x), u.y);
}
float fbm(vec2 p){
  float v = 0.0, a = 0.5;
  for(int i=0;i<4;i++){ v += a*vnoise(p); p *= 2.03; a *= 0.5; }
  return v;
}
`;

const LIGHTS = /* glsl */`
uniform vec3 uLightPos[${MAX_LIGHTS}]; // x, z, intensity
uniform vec3 uLightCol[${MAX_LIGHTS}];
uniform int uLightCount;
uniform vec3 uCam;
uniform vec3 uFogCol;
uniform vec2 uFogRange;
vec3 lightAccum(vec2 wp, float radial, float streak){
  vec3 acc = vec3(0.0);
  for(int i=0;i<${MAX_LIGHTS};i++){
    if(i >= uLightCount) break;
    vec3 lp = uLightPos[i];
    vec2 dv = wp - lp.xy;
    float d2 = dot(dv,dv);
    if(d2 > 4200.0) continue;
    float att = lp.z / (1.0 + d2*0.045);
    acc += uLightCol[i] * att * radial;
    if(streak > 0.0 && dv.y > 0.0 && dv.y < 46.0){
      float st = exp(-dv.x*dv.x*0.07) * exp(-dv.y*0.05) * step(0.0, dv.y);
      acc += uLightCol[i] * st * lp.z * 0.85 * streak;
    }
  }
  return min(acc, vec3(1.15));
}
vec3 applyFog(vec3 col, vec3 wp){
  float fd = length(wp - uCam);
  float f = smoothstep(uFogRange.x, uFogRange.y, fd);
  return mix(col, uFogCol, f);
}
`;

export function makeGroundMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */`
      varying vec3 vW;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      precision highp float;
      varying vec3 vW;
      ${NOISE}
      ${LIGHTS}
      void main(){
        vec2 p = vW.xz;
        float n  = fbm(p*0.055);
        float n2 = vnoise(p*0.4);
        // 夜晚积雪：深夜冷蓝，光池来打亮
        vec3 col = mix(vec3(0.115,0.135,0.235), vec3(0.20,0.23,0.36), n);
        col *= 0.93 + n2*0.07;
        // 蓝色阴影洼地
        float dep = smoothstep(0.55, 0.8, fbm(p*0.018 + 7.3));
        col = mix(col, vec3(0.055,0.07,0.16), dep*0.6);
        // 车辙 / 踩实的雪
        float trk = smoothstep(0.7, 0.85, vnoise(p*0.5 + 21.0));
        col *= 1.0 - trk*0.10;
        // 亮片
        float sp = step(0.994, vnoise(p*3.1 + 5.0));
        col += sp*0.18;
        // 霓虹光池
        col += lightAccum(p, 0.85, 0.0);
        gl_FragColor = vec4(applyFog(col, vW), 1.0);
      }`,
  });
}

export function makeRoadMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    uniforms,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    vertexShader: /* glsl */`
      varying vec3 vW; varying vec2 vUv;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz; vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      precision highp float;
      varying vec3 vW; varying vec2 vUv;
      ${NOISE}
      ${LIGHTS}
      void main(){
        vec2 p = vW.xz;
        float an = vnoise(p*0.9);
        vec3 col = mix(vec3(0.055,0.065,0.10), vec3(0.10,0.115,0.16), an);
        // 积雪：路缘 + 随机雪块
        float edge = smoothstep(0.68, 0.94, abs(vUv.y-0.5)*2.0);
        float snowPat = smoothstep(0.62, 0.78, fbm(p*0.11 + 3.7));
        float snow = clamp(edge*0.95 + snowPat*0.4, 0.0, 1.0);
        vec3 snowC = vec3(0.78,0.83,0.96) * (0.9 + an*0.1);
        col = mix(col, snowC, snow);
        // 车道虚线
        float dash = step(fract(vUv.x), 0.55);
        float center = 1.0 - step(0.03, abs(vUv.y-0.5));
        col = mix(col, vec3(0.82,0.78,0.55), center*dash*(1.0-snow));
        // 边线
        float el = step(abs(vUv.y-0.965), 0.014) + step(abs(vUv.y-0.035), 0.014);
        col = mix(col, vec3(0.62,0.68,0.80), clamp(el,0.0,1.0)*(1.0-snow));
        // 湿路霓虹反射（拉向相机的光条）
        float wet = (1.0 - smoothstep(0.35, 0.9, abs(vUv.y-0.5)*2.0)) * (1.0 - snowPat*0.8) * 0.9;
        col += lightAccum(p, 0.35, wet);
        gl_FragColor = vec4(applyFog(col, vW), 1.0);
      }`,
  });
}

export function makeLightUniforms() {
  return {
    uLightPos: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
    uLightCol: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
    uLightCount: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uFogCol: { value: new THREE.Color(0x0a0e1e) },
    uFogRange: { value: new THREE.Vector2(55, 150) },
  };
}
