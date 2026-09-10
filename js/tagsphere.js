/* ===================================
   TagSphere - skills laid out on a rotating 3D sphere
   Pure CSS transforms with the projection done in JS, so it needs no GPU
   backend and stays readable (real text, selectable, no canvas).
   =================================== */
(function (global) {
    'use strict';

    const PERSPECTIVE = 700;

    // Evenly spaced points on the unit sphere - the golden-angle spiral
    function fibonacciSphere(n) {
        const points = [];
        const golden = Math.PI * (3 - Math.sqrt(5));
        for (let i = 0; i < n; i++) {
            const y = n === 1 ? 0 : 1 - (i / (n - 1)) * 2;
            const r = Math.sqrt(Math.max(0, 1 - y * y));
            const theta = golden * i;
            points.push([Math.cos(theta) * r, y, Math.sin(theta) * r]);
        }
        return points;
    }

    function mount(container, tags) {
        container.innerHTML = '';
        if (!tags.length) return null;

        // Stretched into an ellipsoid: the window is far wider than it is tall,
        // and spreading the tags sideways is what keeps the labels from colliding.
        const RY = 118;
        const RZ = 150;
        let rx = 210;

        const measure = () => {
            const w = container.clientWidth;
            if (w > 0) rx = Math.max(120, Math.min(250, w * 0.36));
        };
        measure();
        if (global.ResizeObserver) new ResizeObserver(measure).observe(container);

        const base = fibonacciSphere(tags.length);

        const items = tags.map((tag, i) => {
            const el = document.createElement('span');
            el.className = 'tag3d';
            el.dataset.cat = tag.cat || '';
            el.textContent = tag.text;
            container.appendChild(el);
            return { el, p: base[i] };
        });

        // Spin speed, in radians per second
        let velX = -0.18;
        let velY = 0.30;
        let angX = 0.2;
        let angY = 0;

        let dragging = false;
        let lastX = 0, lastY = 0;

        container.addEventListener('pointerdown', (e) => {
            dragging = true;
            lastX = e.clientX;
            lastY = e.clientY;
            container.setPointerCapture(e.pointerId);
            container.classList.add('dragging');
        });

        container.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            velY = (e.clientX - lastX) * 0.06;
            velX = -(e.clientY - lastY) * 0.06;
            angY += (e.clientX - lastX) * 0.006;
            angX -= (e.clientY - lastY) * 0.006;
            lastX = e.clientX;
            lastY = e.clientY;
        });

        const release = (e) => {
            if (!dragging) return;
            dragging = false;
            container.classList.remove('dragging');
            if (e.pointerId !== undefined && container.hasPointerCapture(e.pointerId)) {
                container.releasePointerCapture(e.pointerId);
            }
        };
        container.addEventListener('pointerup', release);
        container.addEventListener('pointercancel', release);

        let raf = 0;
        let running = false;
        let last = performance.now();
        const idle = GFX.prefersReducedMotion ? 0 : 1;

        function frame(now) {
            raf = requestAnimationFrame(frame);
            const dt = Math.min((now - last) / 1000, 0.05);
            last = now;

            if (!dragging) {
                // Ease back toward the resting drift instead of stopping dead
                velX += (-0.18 * idle - velX) * Math.min(dt * 1.2, 1);
                velY += (0.30 * idle - velY) * Math.min(dt * 1.2, 1);
                angX += velX * dt;
                angY += velY * dt;
            }

            const cx = Math.cos(angX), sx = Math.sin(angX);
            const cy = Math.cos(angY), sy = Math.sin(angY);

            for (const item of items) {
                const [ux, uy, uz] = item.p;

                // Rotate on the unit sphere, then squash into the ellipsoid.
                // Scaling after the rotation keeps the on-screen extents fixed
                // instead of pulsing as the long axis swings toward the viewer.
                const x1 = ux * cy + uz * sy;
                const z1 = uz * cy - ux * sy;
                const y2 = uy * cx - z1 * sx;
                const z2 = z1 * cx + uy * sx;

                const zz = z2 * RZ;
                const scale = PERSPECTIVE / (PERSPECTIVE - zz);
                const depth = (z2 + 1) / 2; // 0 back, 1 front

                const s = item.el.style;
                s.transform = 'translate(-50%, -50%) translate3d(' +
                    (x1 * rx * scale).toFixed(2) + 'px,' + (y2 * RY * scale).toFixed(2) + 'px,0) scale(' +
                    scale.toFixed(3) + ')';
                s.opacity = (0.28 + depth * 0.72).toFixed(3);
                s.zIndex = String(Math.round(depth * 100));
            }
        }

        return {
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

    global.TagSphere = { mount };
})(window);
