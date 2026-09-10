/* ===================================
   Wallpaper - GPU particle nebula behind the desktop
   WebGPU: 90k particles integrated in a compute shader each frame.
   WebGL2: the same flow field evaluated analytically in the vertex shader.
   Either way the canvas stays transparent so the solid page background shows through.
   =================================== */
(function (global) {
    'use strict';

    const PARTICLE_BYTES = 32; // pos(12) life(4) vel(12) seed(4)

    function particleCount() {
        const area = global.innerWidth * global.innerHeight;
        if (area < 500000) return 18000;   // phones
        if (area < 1400000) return 48000;  // laptops
        return 90000;
    }

    // ===================================
    // WGSL
    // ===================================
    const WGSL_COMMON = /* wgsl */`
struct Particle {
    pos  : vec3f,
    life : f32,
    vel  : vec3f,
    seed : f32,
};
`;

    const WGSL_COMPUTE = WGSL_COMMON + /* wgsl */`
struct Sim {
    time   : f32,
    dt     : f32,
    count  : u32,
    excite : f32, // decays each frame; spikes to 1 on a desktop click
};

@group(0) @binding(0) var<storage, read_write> parts : array<Particle>;
@group(0) @binding(1) var<uniform> sim : Sim;

fn hash31(p : f32) -> vec3f {
    var q = fract(vec3f(p * 0.1031, p * 0.1030, p * 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.xxy + q.yzz) * q.zyx);
}

// Swirling, near divergence-free field - reads as smoke rather than noise.
fn flow(p : vec3f, t : f32) -> vec3f {
    return vec3f(
        sin(p.y * 1.30 + t) * cos(p.z * 0.70 - t * 0.60),
        sin(p.z * 1.10 - t * 0.80) * cos(p.x * 0.90 + t * 0.40),
        sin(p.x * 1.20 + t * 0.50) * cos(p.y * 0.80 - t * 0.30)
    );
}

fn spawn(seed : f32) -> vec3f {
    let h = hash31(seed);
    let a = h.x * 6.2831853;
    // Squaring biases toward the middle, so the disc keeps a bright core
    let r = 1.4 + h.y * h.y * 10.5;
    let thickness = 2.6 - r * 0.12;
    return vec3f(cos(a) * r, (h.z - 0.5) * thickness, sin(a) * r);
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid : vec3u) {
    let i = gid.x;
    if (i >= sim.count) { return; }

    var pt = parts[i];

    let boost = 1.0 + sim.excite * 2.6;
    let f = flow(pt.pos * 0.18, sim.time * 0.25);
    let orbit = vec3f(-pt.pos.z, 0.0, pt.pos.x) * 0.06;
    let flatten = vec3f(0.0, -pt.pos.y * 0.25, 0.0);

    pt.vel = pt.vel * 0.94 + (f * 0.55 + orbit + flatten) * sim.dt * 6.0 * boost;
    pt.pos = pt.pos + pt.vel * sim.dt;
    pt.life = pt.life - sim.dt * 0.06;

    if (pt.life <= 0.0) {
        pt.seed = fract(pt.seed * 1.618 + sim.time * 0.017 + 0.371);
        pt.pos = spawn(pt.seed * 977.0 + f32(i) * 0.013);
        pt.vel = vec3f(0.0);
        pt.life = 1.0;
    }

    parts[i] = pt;
}
`;

    const WGSL_RENDER = WGSL_COMMON + /* wgsl */`
struct Camera {
    view : mat4x4f,
    proj : mat4x4f,
    size : f32,
    pad0 : f32,
    pad1 : f32,
    pad2 : f32,
};

@group(0) @binding(0) var<storage, read> parts : array<Particle>;
@group(0) @binding(1) var<uniform> cam : Camera;

struct VSOut {
    @builtin(position) clip  : vec4f,
    @location(0)       uv    : vec2f,
    @location(1)       color : vec4f,
};

@vertex
fn vs(@builtin(vertex_index) vi : u32, @builtin(instance_index) ii : u32) -> VSOut {
    var corners = array<vec2f, 6>(
        vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
        vec2f(-1.0,  1.0), vec2f(1.0, -1.0), vec2f( 1.0, 1.0)
    );
    let c = corners[vi];
    let pt = parts[ii];

    let speed = clamp(length(pt.vel) * 0.6, 0.0, 1.0);
    // Mixed grain and soft blobs, so the field has depth instead of even speckle
    let grain = fract(pt.seed * 13.17);
    let scale = 0.45 + grain * grain * 2.6;
    let viewPos = cam.view * vec4f(pt.pos, 1.0);
    let billboard = vec4f(viewPos.xy + c * cam.size * scale * (0.7 + speed * 0.6), viewPos.zw);

    // Ubuntu embers: violet at rest, orange in the current, hot white in the fastest streaks.
    let violet = vec3f(0.365, 0.161, 0.325);
    let ember  = vec3f(0.914, 0.329, 0.125);
    let warm   = vec3f(1.000, 0.780, 0.450);
    var col = mix(violet, ember, smoothstep(0.0, 0.6, speed));
    col = mix(col, warm, smoothstep(0.55, 1.0, speed));

    let fade = smoothstep(0.0, 0.12, pt.life) * smoothstep(1.0, 0.78, pt.life);

    var out : VSOut;
    out.clip = cam.proj * billboard;
    out.uv = c;
    // Big soft particles carry less alpha each, or the core blows out
    out.color = vec4f(col, fade * 0.30 / (0.5 + scale * 0.55));
    return out;
}

@fragment
fn fs(in : VSOut) -> @location(0) vec4f {
    let d = length(in.uv);
    if (d > 1.0) { discard; }
    let a = pow(1.0 - d, 2.5) * in.color.a;
    return vec4f(in.color.rgb * a, a); // premultiplied, blended additively
}
`;

    // ===================================
    // GLSL ES 3.00 fallback - no compute, so the flow is evaluated in closed form
    // ===================================
    const GLSL_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aSeed;

uniform mat4 uView;
uniform mat4 uProj;
uniform float uTime;
uniform float uSize;
uniform float uExcite;

out vec2 vUv;
out vec4 vColor;

vec3 flow(vec3 p, float t) {
    return vec3(
        sin(p.y * 1.30 + t) * cos(p.z * 0.70 - t * 0.60),
        sin(p.z * 1.10 - t * 0.80) * cos(p.x * 0.90 + t * 0.40),
        sin(p.x * 1.20 + t * 0.50) * cos(p.y * 0.80 - t * 0.30)
    );
}

void main() {
    float t = uTime * 0.25;

    float a = aSeed.x * 6.2831853;
    float r = 1.4 + aSeed.y * aSeed.y * 10.5;
    float thickness = 2.6 - r * 0.12;
    vec3 base = vec3(cos(a) * r, (aSeed.z - 0.5) * thickness, sin(a) * r);

    float ang = uTime * 0.06 + aSeed.w * 0.4;
    float ca = cos(ang), sa = sin(ang);
    vec3 p = vec3(base.x * ca - base.z * sa, base.y, base.x * sa + base.z * ca);

    float boost = 1.0 + uExcite * 2.6;
    vec3 f = flow(p * 0.18, t);
    p += f * 1.6 * boost;
    p += flow(p * 0.09 + 3.1, t * 0.7) * 0.9 * boost;
    p.y *= 0.75;

    float speed = clamp(length(f) * 0.55, 0.0, 1.0);

    float grain = fract(aSeed.w * 13.17);
    float scale = 0.45 + grain * grain * 2.6;

    vec4 viewPos = uView * vec4(p, 1.0);
    viewPos.xy += aCorner * uSize * scale * (0.7 + speed * 0.6);

    vec3 violet = vec3(0.365, 0.161, 0.325);
    vec3 ember  = vec3(0.914, 0.329, 0.125);
    vec3 warm   = vec3(1.000, 0.780, 0.450);
    vec3 col = mix(violet, ember, smoothstep(0.0, 0.6, speed));
    col = mix(col, warm, smoothstep(0.55, 1.0, speed));

    float pulse = 0.55 + 0.45 * sin(uTime * 0.5 + aSeed.w * 21.0);

    vUv = aCorner;
    vColor = vec4(col, pulse * 0.30 / (0.5 + scale * 0.55));
    gl_Position = uProj * viewPos;
}`;

    const GLSL_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
in vec4 vColor;
out vec4 outColor;

void main() {
    float d = length(vUv);
    if (d > 1.0) discard;
    float a = pow(1.0 - d, 2.5) * vColor.a;
    outColor = vec4(vColor.rgb * a, a);
}`;

    // ===================================
    // Shared camera - slow orbit plus a little parallax from the pointer
    // ===================================
    function makeCamera() {
        const view = GFX.mat4.create();
        const proj = GFX.mat4.create();
        let px = 0, py = 0, tx = 0, ty = 0;

        global.addEventListener('pointermove', (e) => {
            tx = (e.clientX / global.innerWidth - 0.5) * 2;
            ty = (e.clientY / global.innerHeight - 0.5) * 2;
        }, { passive: true });

        return {
            view,
            proj,
            update(time, aspect, zeroOne) {
                px += (tx - px) * 0.04;
                py += (ty - py) * 0.04;

                const ang = time * 0.035 + px * 0.35;
                const eye = [
                    Math.sin(ang) * 17,
                    5.5 + py * 2.6 + Math.sin(time * 0.11) * 0.8,
                    Math.cos(ang) * 17
                ];
                GFX.mat4.lookAt(view, eye, [0, 0, 0], [0, 1, 0]);
                const persp = zeroOne ? GFX.mat4.perspectiveZO : GFX.mat4.perspectiveNO;
                persp(proj, 0.85, aspect, 0.5, 90);
            }
        };
    }

    function seedParticles(count) {
        // pos.xyz, life, vel.xyz, seed
        const data = new Float32Array(count * 8);
        for (let i = 0; i < count; i++) {
            const o = i * 8;
            const a = Math.random() * Math.PI * 2;
            const r = 2.2 + Math.random() * 9.5;
            data[o] = Math.cos(a) * r;
            data[o + 1] = (Math.random() - 0.5) * 3.2;
            data[o + 2] = Math.sin(a) * r;
            data[o + 3] = Math.random(); // life, staggered so respawns never pulse together
            data[o + 7] = Math.random();
        }
        return data;
    }

    function fitCanvas(canvas, maxDpr) {
        const dpr = Math.min(global.devicePixelRatio || 1, maxDpr);
        const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
        const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
            return true;
        }
        return false;
    }

    // ===================================
    // WebGPU path
    // ===================================
    function startWebGPU(canvas, backend, excite) {
        const { device, format } = backend;
        const context = canvas.getContext('webgpu');
        if (!context) return false;

        context.configure({ device, format, alphaMode: 'premultiplied' });

        const count = particleCount();
        const particles = device.createBuffer({
            size: count * PARTICLE_BYTES,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
        });
        device.queue.writeBuffer(particles, 0, seedParticles(count));

        const simUniform = device.createBuffer({
            size: 16,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        });
        const camUniform = device.createBuffer({
            size: 144,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        });

        const computePipeline = device.createComputePipeline({
            layout: 'auto',
            compute: { module: device.createShaderModule({ code: WGSL_COMPUTE }), entryPoint: 'main' }
        });

        const renderModule = device.createShaderModule({ code: WGSL_RENDER });
        const renderPipeline = device.createRenderPipeline({
            layout: 'auto',
            vertex: { module: renderModule, entryPoint: 'vs' },
            fragment: {
                module: renderModule,
                entryPoint: 'fs',
                targets: [{
                    format,
                    blend: {
                        color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
                        alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }
                    }
                }]
            },
            primitive: { topology: 'triangle-list' }
        });

        const computeBind = device.createBindGroup({
            layout: computePipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: particles } },
                { binding: 1, resource: { buffer: simUniform } }
            ]
        });
        const renderBind = device.createBindGroup({
            layout: renderPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: { buffer: particles } },
                { binding: 1, resource: { buffer: camUniform } }
            ]
        });

        const cam = makeCamera();
        const simData = new ArrayBuffer(16);
        const simF32 = new Float32Array(simData);
        const simU32 = new Uint32Array(simData);
        const camData = new Float32Array(36);

        let last = performance.now();
        let clock = 0;
        const speed = GFX.prefersReducedMotion ? 0.15 : 1;

        function frame(now) {
            if (document.hidden) {
                last = now;
                requestAnimationFrame(frame);
                return;
            }

            const dt = Math.min((now - last) / 1000, 0.05) * speed;
            last = now;
            clock += dt;
            excite.value *= Math.exp(-dt * 2.4);

            fitCanvas(canvas, 1.5);
            cam.update(clock, canvas.width / canvas.height, true);

            simF32[0] = clock;
            simF32[1] = dt;
            simU32[2] = count;
            simF32[3] = excite.value;
            device.queue.writeBuffer(simUniform, 0, simData);

            camData.set(cam.view, 0);
            camData.set(cam.proj, 16);
            camData[32] = 0.055;
            device.queue.writeBuffer(camUniform, 0, camData);

            const encoder = device.createCommandEncoder();

            const cpass = encoder.beginComputePass();
            cpass.setPipeline(computePipeline);
            cpass.setBindGroup(0, computeBind);
            cpass.dispatchWorkgroups(Math.ceil(count / 64));
            cpass.end();

            const rpass = encoder.beginRenderPass({
                colorAttachments: [{
                    view: context.getCurrentTexture().createView(),
                    clearValue: { r: 0, g: 0, b: 0, a: 0 },
                    loadOp: 'clear',
                    storeOp: 'store'
                }]
            });
            rpass.setPipeline(renderPipeline);
            rpass.setBindGroup(0, renderBind);
            rpass.draw(6, count);
            rpass.end();

            device.queue.submit([encoder.finish()]);
            requestAnimationFrame(frame);
        }

        requestAnimationFrame(frame);
        return true;
    }

    // ===================================
    // WebGL2 path
    // ===================================
    function startWebGL2(canvas, excite) {
        const gl = canvas.getContext('webgl2', {
            alpha: true,
            premultipliedAlpha: true,
            antialias: false,
            depth: false,
            powerPreference: 'low-power'
        });
        if (!gl) return false;

        function compile(type, src) {
            const sh = gl.createShader(type);
            gl.shaderSource(sh, src);
            gl.compileShader(sh);
            if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
                console.error('[wallpaper] shader error:', gl.getShaderInfoLog(sh));
                return null;
            }
            return sh;
        }

        const vs = compile(gl.VERTEX_SHADER, GLSL_VERT);
        const fs = compile(gl.FRAGMENT_SHADER, GLSL_FRAG);
        if (!vs || !fs) return false;

        const prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            console.error('[wallpaper] link error:', gl.getProgramInfoLog(prog));
            return false;
        }
        gl.useProgram(prog);

        const count = Math.min(particleCount(), 40000);

        const quad = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
        const seeds = new Float32Array(count * 4);
        for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();

        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);

        const quadBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
        gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        const seedBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, seedBuf);
        gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(1, 1);

        const uView = gl.getUniformLocation(prog, 'uView');
        const uProj = gl.getUniformLocation(prog, 'uProj');
        const uTime = gl.getUniformLocation(prog, 'uTime');
        const uSize = gl.getUniformLocation(prog, 'uSize');
        const uExcite = gl.getUniformLocation(prog, 'uExcite');

        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.clearColor(0, 0, 0, 0);

        const cam = makeCamera();
        let last = performance.now();
        let clock = 0;
        const speed = GFX.prefersReducedMotion ? 0.15 : 1;

        function frame(now) {
            if (document.hidden) {
                last = now;
                requestAnimationFrame(frame);
                return;
            }

            const dt = Math.min((now - last) / 1000, 0.05) * speed;
            clock += dt;
            last = now;
            excite.value *= Math.exp(-dt * 2.4);

            fitCanvas(canvas, 1.5);
            gl.viewport(0, 0, canvas.width, canvas.height);
            cam.update(clock, canvas.width / canvas.height, false);

            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.useProgram(prog);
            gl.bindVertexArray(vao);
            gl.uniformMatrix4fv(uView, false, cam.view);
            gl.uniformMatrix4fv(uProj, false, cam.proj);
            gl.uniform1f(uTime, clock);
            gl.uniform1f(uSize, 0.06);
            gl.uniform1f(uExcite, excite.value);
            gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);

            requestAnimationFrame(frame);
        }

        requestAnimationFrame(frame);
        return true;
    }

    // ===================================
    // Entry point
    // ===================================
    async function init(canvas) {
        const backend = await GFX.detect();
        const excite = { value: 0 };
        const pulse = () => { excite.value = 1; };

        if (backend.kind === 'webgpu' && startWebGPU(canvas, backend, excite)) {
            return { label: backend.label, pulse };
        }
        if (backend.kind !== 'none' && startWebGL2(canvas, excite)) {
            return { label: 'WebGL 2', pulse };
        }

        canvas.style.display = 'none';
        return { label: 'CSS only', pulse() { } };
    }

    global.Wallpaper = { init };
})(window);
