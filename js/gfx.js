/* ===================================
   GFX - shared 3D helpers
   Backend detection (WebGPU, falling back to WebGL2),
   column-major matrix math and procedural geometry.
   =================================== */
(function (global) {
    'use strict';

    // ===================================
    // mat4 (column-major, matches GLSL/WGSL memory layout)
    // ===================================
    const mat4 = {
        create() {
            return new Float32Array(16);
        },

        identity(o) {
            o.fill(0);
            o[0] = o[5] = o[10] = o[15] = 1;
            return o;
        },

        // Depth range [0, 1] - WebGPU clip space
        perspectiveZO(o, fovy, aspect, near, far) {
            const f = 1 / Math.tan(fovy / 2);
            o.fill(0);
            o[0] = f / aspect;
            o[5] = f;
            o[10] = far / (near - far);
            o[11] = -1;
            o[14] = (far * near) / (near - far);
            return o;
        },

        // Depth range [-1, 1] - WebGL clip space
        perspectiveNO(o, fovy, aspect, near, far) {
            const f = 1 / Math.tan(fovy / 2);
            o.fill(0);
            o[0] = f / aspect;
            o[5] = f;
            o[10] = (far + near) / (near - far);
            o[11] = -1;
            o[14] = (2 * far * near) / (near - far);
            return o;
        },

        lookAt(o, eye, center, up) {
            let zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
            let l = Math.hypot(zx, zy, zz) || 1;
            zx /= l; zy /= l; zz /= l;

            let xx = up[1] * zz - up[2] * zy;
            let xy = up[2] * zx - up[0] * zz;
            let xz = up[0] * zy - up[1] * zx;
            l = Math.hypot(xx, xy, xz) || 1;
            xx /= l; xy /= l; xz /= l;

            const yx = zy * xz - zz * xy;
            const yy = zz * xx - zx * xz;
            const yz = zx * xy - zy * xx;

            o[0] = xx; o[1] = yx; o[2] = zx; o[3] = 0;
            o[4] = xy; o[5] = yy; o[6] = zy; o[7] = 0;
            o[8] = xz; o[9] = yz; o[10] = zz; o[11] = 0;
            o[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
            o[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
            o[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
            o[15] = 1;
            return o;
        },

        multiply(o, a, b) {
            for (let c = 0; c < 4; c++) {
                const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
                o[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
                o[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
                o[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
                o[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
            }
            return o;
        },

        // Rotation only (no translation/scale), from yaw around Y then pitch around X
        fromYawPitch(o, yaw, pitch) {
            const cy = Math.cos(yaw), sy = Math.sin(yaw);
            const cp = Math.cos(pitch), sp = Math.sin(pitch);
            // R = Rx(pitch) * Ry(yaw)
            o[0] = cy; o[1] = sp * sy; o[2] = -cp * sy; o[3] = 0;
            o[4] = 0; o[5] = cp; o[6] = sp; o[7] = 0;
            o[8] = sy; o[9] = -sp * cy; o[10] = cp * cy; o[11] = 0;
            o[12] = 0; o[13] = 0; o[14] = 0; o[15] = 1;
            return o;
        }
    };

    // ===================================
    // Backend detection - one GPUDevice shared by every canvas on the page
    // ===================================
    let backendPromise = null;

    function detect() {
        if (backendPromise) return backendPromise;

        backendPromise = (async () => {
            if (global.navigator && navigator.gpu) {
                try {
                    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'low-power' });
                    if (adapter) {
                        const device = await adapter.requestDevice();
                        // A lost device means every scene built on it is dead; downgrade loudly.
                        device.lost.then((info) => {
                            console.warn('[gfx] WebGPU device lost:', info.message);
                        });
                        return {
                            kind: 'webgpu',
                            label: 'WebGPU',
                            device,
                            format: navigator.gpu.getPreferredCanvasFormat()
                        };
                    }
                } catch (err) {
                    console.warn('[gfx] WebGPU unavailable, falling back:', err);
                }
            }

            const probe = document.createElement('canvas');
            if (probe.getContext('webgl2')) {
                return { kind: 'webgl2', label: 'WebGL 2' };
            }

            return { kind: 'none', label: 'CSS only' };
        })();

        return backendPromise;
    }

    // ===================================
    // Procedural geometry - all return { positions, normals, indices }
    // ===================================

    function buildIndexed(positions, normals, indices) {
        return {
            positions: new Float32Array(positions),
            normals: new Float32Array(normals),
            indices: positions.length / 3 > 65535 ? new Uint32Array(indices) : new Uint16Array(indices)
        };
    }

    // (p, q) torus knot swept with a tube of radius `tube`
    function torusKnot(p, q, radius, tube, tubularSegments, radialSegments) {
        const positions = [], normals = [], indices = [];

        const curve = (u, out) => {
            const cu = Math.cos(u), su = Math.sin(u);
            const qu = (q / p) * u;
            const cs = Math.cos(qu);
            out[0] = radius * (2 + cs) * 0.5 * cu;
            out[1] = radius * (2 + cs) * 0.5 * su;
            out[2] = radius * Math.sin(qu) * 0.5;
        };

        const P1 = [0, 0, 0], P2 = [0, 0, 0];
        const T = [0, 0, 0], N = [0, 0, 0], B = [0, 0, 0];

        for (let i = 0; i <= tubularSegments; i++) {
            const u = (i / tubularSegments) * p * Math.PI * 2;
            curve(u, P1);
            curve(u + 0.01, P2);

            for (let k = 0; k < 3; k++) T[k] = P2[k] - P1[k];
            let l = Math.hypot(T[0], T[1], T[2]) || 1;
            for (let k = 0; k < 3; k++) T[k] /= l;

            // Bitangent from the curve's own bend, normal from T x B
            for (let k = 0; k < 3; k++) N[k] = P2[k] + P1[k];
            B[0] = T[1] * N[2] - T[2] * N[1];
            B[1] = T[2] * N[0] - T[0] * N[2];
            B[2] = T[0] * N[1] - T[1] * N[0];
            l = Math.hypot(B[0], B[1], B[2]) || 1;
            for (let k = 0; k < 3; k++) B[k] /= l;

            N[0] = B[1] * T[2] - B[2] * T[1];
            N[1] = B[2] * T[0] - B[0] * T[2];
            N[2] = B[0] * T[1] - B[1] * T[0];

            for (let j = 0; j <= radialSegments; j++) {
                const v = (j / radialSegments) * Math.PI * 2;
                const cv = -Math.cos(v), sv = Math.sin(v);
                const nx = cv * N[0] + sv * B[0];
                const ny = cv * N[1] + sv * B[1];
                const nz = cv * N[2] + sv * B[2];
                positions.push(P1[0] + tube * nx, P1[1] + tube * ny, P1[2] + tube * nz);
                normals.push(nx, ny, nz);
            }
        }

        for (let i = 1; i <= tubularSegments; i++) {
            for (let j = 1; j <= radialSegments; j++) {
                const a = (radialSegments + 1) * (i - 1) + (j - 1);
                const b = (radialSegments + 1) * i + (j - 1);
                const c = (radialSegments + 1) * i + j;
                const d = (radialSegments + 1) * (i - 1) + j;
                indices.push(a, b, d, b, c, d);
            }
        }

        return buildIndexed(positions, normals, indices);
    }

    function torus(radius, tube, tubularSegments, radialSegments) {
        const positions = [], normals = [], indices = [];

        for (let i = 0; i <= tubularSegments; i++) {
            const u = (i / tubularSegments) * Math.PI * 2;
            const cu = Math.cos(u), su = Math.sin(u);

            for (let j = 0; j <= radialSegments; j++) {
                const v = (j / radialSegments) * Math.PI * 2;
                const cv = Math.cos(v), sv = Math.sin(v);
                positions.push((radius + tube * cv) * cu, (radius + tube * cv) * su, tube * sv);
                normals.push(cv * cu, cv * su, sv);
            }
        }

        for (let i = 1; i <= tubularSegments; i++) {
            for (let j = 1; j <= radialSegments; j++) {
                const a = (radialSegments + 1) * (i - 1) + (j - 1);
                const b = (radialSegments + 1) * i + (j - 1);
                const c = (radialSegments + 1) * i + j;
                const d = (radialSegments + 1) * (i - 1) + j;
                indices.push(a, b, d, b, c, d);
            }
        }

        return buildIndexed(positions, normals, indices);
    }

    // Icosahedron subdivided `order` times and pushed onto the unit sphere
    function icosphere(radius, order) {
        const t = (1 + Math.sqrt(5)) / 2;
        let verts = [
            [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
            [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
            [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]
        ];
        let faces = [
            [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
            [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
            [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
            [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]
        ];

        for (let s = 0; s < order; s++) {
            const cache = new Map();
            const next = [];

            const midpoint = (a, b) => {
                const key = a < b ? a + ':' + b : b + ':' + a;
                let idx = cache.get(key);
                if (idx !== undefined) return idx;
                const va = verts[a], vb = verts[b];
                verts.push([(va[0] + vb[0]) / 2, (va[1] + vb[1]) / 2, (va[2] + vb[2]) / 2]);
                idx = verts.length - 1;
                cache.set(key, idx);
                return idx;
            };

            for (const [a, b, c] of faces) {
                const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
                next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
            }
            faces = next;
        }

        const positions = [], normals = [], indices = [];
        for (const v of verts) {
            const l = Math.hypot(v[0], v[1], v[2]) || 1;
            const nx = v[0] / l, ny = v[1] / l, nz = v[2] / l;
            positions.push(nx * radius, ny * radius, nz * radius);
            normals.push(nx, ny, nz);
        }
        for (const f of faces) indices.push(f[0], f[1], f[2]);

        return buildIndexed(positions, normals, indices);
    }

    const prefersReducedMotion = global.matchMedia
        ? global.matchMedia('(prefers-reduced-motion: reduce)').matches
        : false;

    global.GFX = {
        mat4,
        detect,
        geometry: { torusKnot, torus, icosphere },
        prefersReducedMotion
    };
})(window);
