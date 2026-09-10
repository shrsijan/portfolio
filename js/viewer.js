/* ===================================
   Viewer - interactive lit mesh renderer for the "3D Viewer" window
   Drag to orbit, scroll to zoom. Renders on WebGPU (4x MSAA) when the
   browser has it, otherwise on WebGL2. Only runs while the window is open.
   =================================== */
(function (global) {
    'use strict';

    const SHAPES = {
        knot: () => GFX.geometry.torusKnot(2, 3, 1.35, 0.36, 220, 26),
        sphere: () => GFX.geometry.icosphere(1.5, 4),
        torus: () => GFX.geometry.torus(1.25, 0.5, 160, 40)
    };

    const TINTS = {
        knot: [0.914, 0.329, 0.125],
        sphere: [0.478, 0.310, 0.545],
        torus: [0.180, 0.560, 0.620]
    };

    const WGSL = /* wgsl */`
struct U {
    mvp    : mat4x4f,
    model  : mat4x4f,
    camPos : vec4f,
    tint   : vec4f,
};

@group(0) @binding(0) var<uniform> u : U;

struct VSOut {
    @builtin(position) clip : vec4f,
    @location(0)       nrm  : vec3f,
    @location(1)       wpos : vec3f,
};

@vertex
fn vs(@location(0) pos : vec3f, @location(1) nrm : vec3f) -> VSOut {
    var out : VSOut;
    out.clip = u.mvp * vec4f(pos, 1.0);
    out.nrm = (u.model * vec4f(nrm, 0.0)).xyz;
    out.wpos = (u.model * vec4f(pos, 1.0)).xyz;
    return out;
}

@fragment
fn fs(in : VSOut) -> @location(0) vec4f {
    let N = normalize(in.nrm);
    let V = normalize(u.camPos.xyz - in.wpos);
    let L1 = normalize(vec3f(0.6, 0.8, 0.5));
    let L2 = normalize(vec3f(-0.7, -0.2, -0.4));

    let key = max(dot(N, L1), 0.0);
    let fill = max(dot(N, L2), 0.0) * 0.35;
    let H = normalize(L1 + V);
    let spec = pow(max(dot(N, H), 0.0), 48.0) * 0.65;
    let fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);

    var col = u.tint.rgb * (0.10 + key * 0.90);
    col += vec3f(1.00, 0.92, 0.85) * spec;
    col += vec3f(0.365, 0.161, 0.325) * fill;
    col += vec3f(0.914, 0.329, 0.125) * fres * 1.15;

    return vec4f(col, 1.0);
}
`;

    const GLSL_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;

uniform mat4 uMVP;
uniform mat4 uModel;

out vec3 vNrm;
out vec3 vWorld;

void main() {
    vNrm = mat3(uModel) * aNrm;
    vWorld = (uModel * vec4(aPos, 1.0)).xyz;
    gl_Position = uMVP * vec4(aPos, 1.0);
}`;

    const GLSL_FRAG = `#version 300 es
precision highp float;

in vec3 vNrm;
in vec3 vWorld;

uniform vec3 uCamPos;
uniform vec3 uTint;

out vec4 outColor;

void main() {
    vec3 N = normalize(vNrm);
    vec3 V = normalize(uCamPos - vWorld);
    vec3 L1 = normalize(vec3(0.6, 0.8, 0.5));
    vec3 L2 = normalize(vec3(-0.7, -0.2, -0.4));

    float key = max(dot(N, L1), 0.0);
    float fill = max(dot(N, L2), 0.0) * 0.35;
    vec3 H = normalize(L1 + V);
    float spec = pow(max(dot(N, H), 0.0), 48.0) * 0.65;
    float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);

    vec3 col = uTint * (0.10 + key * 0.90);
    col += vec3(1.00, 0.92, 0.85) * spec;
    col += vec3(0.365, 0.161, 0.325) * fill;
    col += vec3(0.914, 0.329, 0.125) * fres * 1.15;

    outColor = vec4(col, 1.0);
}`;

    // ===================================
    // Orbit input - shared by both backends
    // ===================================
    function makeOrbit(canvas) {
        const state = { yaw: 0.6, pitch: 0.35, dist: 6.1, dragging: false, idle: 0 };
        let lastX = 0, lastY = 0;

        canvas.addEventListener('pointerdown', (e) => {
            state.dragging = true;
            state.idle = 0;
            lastX = e.clientX;
            lastY = e.clientY;
            canvas.setPointerCapture(e.pointerId);
        });

        canvas.addEventListener('pointermove', (e) => {
            if (!state.dragging) return;
            state.yaw += (e.clientX - lastX) * 0.008;
            state.pitch += (e.clientY - lastY) * 0.008;
            state.pitch = Math.max(-1.45, Math.min(1.45, state.pitch));
            lastX = e.clientX;
            lastY = e.clientY;
        });

        const release = (e) => {
            if (!state.dragging) return;
            state.dragging = false;
            if (e.pointerId !== undefined && canvas.hasPointerCapture(e.pointerId)) {
                canvas.releasePointerCapture(e.pointerId);
            }
        };
        canvas.addEventListener('pointerup', release);
        canvas.addEventListener('pointercancel', release);

        canvas.addEventListener('wheel', (e) => {
            e.preventDefault();
            state.dist = Math.max(3.2, Math.min(12, state.dist + e.deltaY * 0.004));
        }, { passive: false });

        return state;
    }

    function fitCanvas(canvas) {
        const dpr = Math.min(global.devicePixelRatio || 1, 2);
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
    function createWebGPU(canvas, backend) {
        const { device, format } = backend;
        const context = canvas.getContext('webgpu');
        if (!context) return null;

        context.configure({ device, format, alphaMode: 'premultiplied' });

        const SAMPLES = 4;
        const module = device.createShaderModule({ code: WGSL });

        const pipeline = device.createRenderPipeline({
            layout: 'auto',
            vertex: {
                module,
                entryPoint: 'vs',
                buffers: [
                    { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
                    { arrayStride: 12, attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x3' }] }
                ]
            },
            fragment: { module, entryPoint: 'fs', targets: [{ format }] },
            primitive: { topology: 'triangle-list', cullMode: 'none' },
            depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
            multisample: { count: SAMPLES }
        });

        const uniform = device.createBuffer({
            size: 160,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
        });
        const bindGroup = device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: { buffer: uniform } }]
        });

        function upload(array, usage) {
            const size = Math.ceil(array.byteLength / 4) * 4;
            const buf = device.createBuffer({ size, usage, mappedAtCreation: true });
            new Uint8Array(buf.getMappedRange()).set(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
            buf.unmap();
            return buf;
        }

        const meshes = {};
        for (const name of Object.keys(SHAPES)) {
            const geo = SHAPES[name]();
            meshes[name] = {
                pos: upload(geo.positions, GPUBufferUsage.VERTEX),
                nrm: upload(geo.normals, GPUBufferUsage.VERTEX),
                idx: upload(geo.indices, GPUBufferUsage.INDEX),
                indexCount: geo.indices.length,
                indexFormat: geo.indices instanceof Uint32Array ? 'uint32' : 'uint16'
            };
        }

        let msaaTex = null, depthTex = null, sizedFor = '';

        function ensureTargets() {
            const key = canvas.width + 'x' + canvas.height;
            if (key === sizedFor) return;
            sizedFor = key;
            if (msaaTex) msaaTex.destroy();
            if (depthTex) depthTex.destroy();
            msaaTex = device.createTexture({
                size: [canvas.width, canvas.height],
                sampleCount: SAMPLES,
                format,
                usage: GPUTextureUsage.RENDER_ATTACHMENT
            });
            depthTex = device.createTexture({
                size: [canvas.width, canvas.height],
                sampleCount: SAMPLES,
                format: 'depth24plus',
                usage: GPUTextureUsage.RENDER_ATTACHMENT
            });
        }

        const uniformData = new Float32Array(40);

        return function draw(shape, mvp, model, camPos) {
            ensureTargets();

            uniformData.set(mvp, 0);
            uniformData.set(model, 16);
            uniformData[32] = camPos[0];
            uniformData[33] = camPos[1];
            uniformData[34] = camPos[2];
            const tint = TINTS[shape];
            uniformData[36] = tint[0];
            uniformData[37] = tint[1];
            uniformData[38] = tint[2];
            uniformData[39] = 1;
            device.queue.writeBuffer(uniform, 0, uniformData);

            const mesh = meshes[shape];
            const encoder = device.createCommandEncoder();
            const pass = encoder.beginRenderPass({
                colorAttachments: [{
                    view: msaaTex.createView(),
                    resolveTarget: context.getCurrentTexture().createView(),
                    clearValue: { r: 0, g: 0, b: 0, a: 0 },
                    loadOp: 'clear',
                    storeOp: 'discard'
                }],
                depthStencilAttachment: {
                    view: depthTex.createView(),
                    depthClearValue: 1,
                    depthLoadOp: 'clear',
                    depthStoreOp: 'discard'
                }
            });
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, bindGroup);
            pass.setVertexBuffer(0, mesh.pos);
            pass.setVertexBuffer(1, mesh.nrm);
            pass.setIndexBuffer(mesh.idx, mesh.indexFormat);
            pass.drawIndexed(mesh.indexCount);
            pass.end();

            device.queue.submit([encoder.finish()]);
        };
    }

    // ===================================
    // WebGL2 path
    // ===================================
    function createWebGL2(canvas) {
        const gl = canvas.getContext('webgl2', {
            alpha: true,
            premultipliedAlpha: true,
            antialias: true,
            depth: true
        });
        if (!gl) return null;

        function compile(type, src) {
            const sh = gl.createShader(type);
            gl.shaderSource(sh, src);
            gl.compileShader(sh);
            if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
                console.error('[viewer] shader error:', gl.getShaderInfoLog(sh));
                return null;
            }
            return sh;
        }

        const vs = compile(gl.VERTEX_SHADER, GLSL_VERT);
        const fs = compile(gl.FRAGMENT_SHADER, GLSL_FRAG);
        if (!vs || !fs) return null;

        const prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            console.error('[viewer] link error:', gl.getProgramInfoLog(prog));
            return null;
        }

        const uMVP = gl.getUniformLocation(prog, 'uMVP');
        const uModel = gl.getUniformLocation(prog, 'uModel');
        const uCamPos = gl.getUniformLocation(prog, 'uCamPos');
        const uTint = gl.getUniformLocation(prog, 'uTint');

        const meshes = {};
        for (const name of Object.keys(SHAPES)) {
            const geo = SHAPES[name]();
            const vao = gl.createVertexArray();
            gl.bindVertexArray(vao);

            const posBuf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
            gl.bufferData(gl.ARRAY_BUFFER, geo.positions, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

            const nrmBuf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, nrmBuf);
            gl.bufferData(gl.ARRAY_BUFFER, geo.normals, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(1);
            gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

            const idxBuf = gl.createBuffer();
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
            gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.indices, gl.STATIC_DRAW);

            gl.bindVertexArray(null);

            meshes[name] = {
                vao,
                indexCount: geo.indices.length,
                indexType: geo.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT
            };
        }

        gl.enable(gl.DEPTH_TEST);
        gl.clearColor(0, 0, 0, 0);

        return function draw(shape, mvp, model, camPos) {
            const mesh = meshes[shape];
            const tint = TINTS[shape];

            gl.viewport(0, 0, canvas.width, canvas.height);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            gl.useProgram(prog);
            gl.uniformMatrix4fv(uMVP, false, mvp);
            gl.uniformMatrix4fv(uModel, false, model);
            gl.uniform3fv(uCamPos, camPos);
            gl.uniform3fv(uTint, tint);
            gl.bindVertexArray(mesh.vao);
            gl.drawElements(gl.TRIANGLES, mesh.indexCount, mesh.indexType, 0);
            gl.bindVertexArray(null);
        };
    }

    // ===================================
    // Entry point
    // ===================================
    async function init(canvas, opts) {
        const backend = await GFX.detect();
        const zeroOne = backend.kind === 'webgpu';

        let draw = null;
        if (backend.kind === 'webgpu') draw = createWebGPU(canvas, backend);
        if (!draw && backend.kind !== 'none') draw = createWebGL2(canvas);

        if (!draw) {
            canvas.style.display = 'none';
            return { label: 'unavailable', setShape() { }, setRunning() { } };
        }

        const orbit = makeOrbit(canvas);
        const proj = GFX.mat4.create();
        const view = GFX.mat4.create();
        const model = GFX.mat4.create();
        const vp = GFX.mat4.create();
        const mvp = GFX.mat4.create();

        let shape = (opts && opts.shape) || 'knot';
        let running = false;
        let raf = 0;
        let last = performance.now();
        let clock = 0;
        const spin = GFX.prefersReducedMotion ? 0 : 0.22;

        function frame(now) {
            raf = requestAnimationFrame(frame);
            if (document.hidden) { last = now; return; }

            const dt = Math.min((now - last) / 1000, 0.05);
            last = now;
            clock += dt;

            fitCanvas(canvas);

            // Idle for a moment after a drag before the auto-spin picks back up
            if (orbit.dragging) orbit.idle = 0;
            else orbit.idle = Math.min(orbit.idle + dt, 3);
            if (!orbit.dragging) orbit.yaw += spin * dt * Math.min(orbit.idle / 1.5, 1);

            const camPos = [0, 0, orbit.dist];
            const persp = zeroOne ? GFX.mat4.perspectiveZO : GFX.mat4.perspectiveNO;
            persp(proj, 0.9, canvas.width / canvas.height, 0.1, 100);
            GFX.mat4.lookAt(view, camPos, [0, 0, 0], [0, 1, 0]);
            GFX.mat4.fromYawPitch(model, orbit.yaw, orbit.pitch);
            GFX.mat4.multiply(vp, proj, view);
            GFX.mat4.multiply(mvp, vp, model);

            draw(shape, mvp, model, camPos);
        }

        return {
            label: backend.kind === 'webgpu' ? 'WebGPU' : 'WebGL 2',
            setShape(next) {
                if (SHAPES[next]) shape = next;
            },
            setRunning(on) {
                if (on === running) return;
                running = on;
                if (on) {
                    last = performance.now();
                    raf = requestAnimationFrame(frame);
                } else {
                    cancelAnimationFrame(raf);
                }
            }
        };
    }

    global.Viewer = { init, shapes: Object.keys(SHAPES) };
})(window);
