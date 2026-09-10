// ===================================
// DOM Ready
// ===================================
document.addEventListener('DOMContentLoaded', () => {
    initWelcomeScreen();
    initClock();
    initDesktopIcons();
    initWindowSystem();
    initDock();
    initPowerMenu();
    initClickRipple();
    init3D();
});

// ===================================
// Click Ripple
// A small ring on every click/tap across the desktop and welcome screen -
// cheap, gradient-free feedback that makes the whole surface feel alive.
// ===================================
function initClickRipple() {
    const surfaces = [document.getElementById('desktop-area'), document.getElementById('welcome-screen')];

    surfaces.forEach((surface) => {
        if (!surface) return;
        surface.addEventListener('pointerdown', (e) => {
            const ripple = document.createElement('div');
            ripple.className = 'click-ripple';
            ripple.style.left = e.clientX + 'px';
            ripple.style.top = e.clientY + 'px';
            document.body.appendChild(ripple);
            ripple.addEventListener('animationend', () => ripple.remove(), { once: true });

            if (window.__wallpaperPulse) window.__wallpaperPulse();
        });
    });
}

// Scenes render only while their window is on screen, so the window system
// announces every open/close instead of each scene polling for visibility.
function emitWindowState(windowId, visible) {
    document.dispatchEvent(new CustomEvent('window:state', {
        detail: { id: windowId, visible: visible }
    }));
}

// ===================================
// Welcome Screen
// ===================================
function initWelcomeScreen() {
    const welcomeScreen = document.getElementById('welcome-screen');
    const desktop = document.getElementById('desktop');

    if (!welcomeScreen || !desktop) return;

    welcomeScreen.addEventListener('click', () => {
        welcomeScreen.classList.add('hidden');
        setTimeout(() => {
            desktop.classList.add('visible');
            updateDockIndicator('about', true);
        }, 400);
    });
}

// ===================================
// Clock
// ===================================
function initClock() {
    updatePanelTime();
    setInterval(updatePanelTime, 1000);
}

function updatePanelTime() {
    const timeEl = document.getElementById('panel-time');
    if (timeEl) {
        const now = new Date();
        const options = {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
            hour12: true
        };
        timeEl.textContent = now.toLocaleDateString('en-US', options);
    }
}

// ===================================
// Desktop Icons
// ===================================
function initDesktopIcons() {
    const icons = document.querySelectorAll('.desktop-icon');

    icons.forEach(icon => {
        icon.addEventListener('click', () => {
            icons.forEach(i => i.classList.remove('selected'));
            icon.classList.add('selected');
        });

        icon.addEventListener('dblclick', () => {
            const windowId = icon.dataset.window;
            const link = icon.dataset.link;

            if (link) {
                window.open(link, '_blank');
            } else if (windowId) {
                openWindow(windowId);
            }
        });
    });

    const desktopArea = document.getElementById('desktop-area');
    if (desktopArea) {
        desktopArea.addEventListener('click', (e) => {
            if (e.target.id === 'desktop-area' || e.target.classList.contains('windows-container')) {
                icons.forEach(i => i.classList.remove('selected'));
            }
        });
    }
}

// ===================================
// Window System
// ===================================
let windowZIndex = 10;
let activeWindow = null;
let windowPositions = {};

function initWindowSystem() {
    const windows = document.querySelectorAll('.window');

    windows.forEach((win, index) => {
        const windowId = win.dataset.window;

        if (!win.style.left) {
            const offset = index * 30;
            win.style.left = (150 + offset) + 'px';
            win.style.top = (50 + offset) + 'px';
        }

        windowPositions[windowId] = {
            left: parseInt(win.style.left) || 150,
            top: parseInt(win.style.top) || 50,
            width: win.offsetWidth,
            height: win.offsetHeight
        };

        const header = win.querySelector('.window-header');
        initDragging(win, header);

        const controls = win.querySelectorAll('.window-btn');
        controls.forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                handleWindowAction(windowId, btn.dataset.action);
            });
        });

        win.addEventListener('mousedown', () => {
            focusWindow(windowId);
        });
    });
}

function openWindow(windowId) {
    const win = document.getElementById('window-' + windowId);
    if (!win) return;

    const wasHidden = win.classList.contains('minimized') || !win.classList.contains('open');

    if (win.classList.contains('minimized')) {
        win.classList.remove('minimized');
    }

    if (!win.classList.contains('open')) {
        win.classList.add('open');
        updateDockIndicator(windowId, true);
    }

    if (wasHidden) {
        genieIn(win, windowId);
        bounceDock(windowId);
    }

    focusWindow(windowId);
    emitWindowState(windowId, true);

    if (windowId === 'skills') {
        animateSkillBars();
    }
}

function closeWindow(windowId) {
    const win = document.getElementById('window-' + windowId);
    if (!win) return;

    setGenieVars(win, windowId);
    win.classList.add('closing');
    emitWindowState(windowId, false);
    setTimeout(() => {
        win.classList.remove('open', 'closing', 'maximized');
        updateDockIndicator(windowId, false);
    }, 220);
}

// ===================================
// Genie effect - windows fly to/from their dock icon on open/close,
// and the dock icon bounces the way a launching app would.
// ===================================
function setGenieVars(win, windowId) {
    const dockItem = document.querySelector('.dock-item[data-window="' + windowId + '"]');
    const area = document.getElementById('desktop-area');
    if (!dockItem || !area) return;

    const dockRect = dockItem.getBoundingClientRect();
    const areaRect = area.getBoundingClientRect();
    const pos = windowPositions[windowId] || {};
    const width = pos.width || 650;
    const height = pos.height || 480;
    const left = pos.left != null ? pos.left : (parseInt(win.style.left) || 150);
    const top = pos.top != null ? pos.top : (parseInt(win.style.top) || 50);

    const winCenterX = areaRect.left + left + width / 2;
    const winCenterY = areaRect.top + top + height / 2;
    const dockCenterX = dockRect.left + dockRect.width / 2;
    const dockCenterY = dockRect.top + dockRect.height / 2;

    const scale = Math.max(0.06, Math.min(dockRect.width / width, dockRect.height / height));

    win.style.setProperty('--genie-dx', (dockCenterX - winCenterX) + 'px');
    win.style.setProperty('--genie-dy', (dockCenterY - winCenterY) + 'px');
    win.style.setProperty('--genie-scale', scale.toFixed(3));
}

function genieIn(win, windowId) {
    setGenieVars(win, windowId);
    win.classList.remove('materializing');
    void win.offsetWidth; // restart the animation if it's still mid-flight
    win.classList.add('materializing');
    win.addEventListener('animationend', () => win.classList.remove('materializing'), { once: true });
}

function bounceDock(windowId) {
    const dockItem = document.querySelector('.dock-item[data-window="' + windowId + '"]');
    if (!dockItem) return;
    dockItem.classList.remove('bounce');
    void dockItem.offsetWidth;
    dockItem.classList.add('bounce');
    dockItem.addEventListener('animationend', () => dockItem.classList.remove('bounce'), { once: true });
}

function minimizeWindow(windowId) {
    const win = document.getElementById('window-' + windowId);
    if (!win) return;
    win.classList.add('minimized');
    emitWindowState(windowId, false);
}

function maximizeWindow(windowId) {
    const win = document.getElementById('window-' + windowId);
    if (!win) return;

    if (win.classList.contains('maximized')) {
        win.classList.remove('maximized');
        const pos = windowPositions[windowId];
        if (pos) {
            win.style.left = pos.left + 'px';
            win.style.top = pos.top + 'px';
            win.style.width = pos.width + 'px';
            win.style.height = pos.height + 'px';
        }
    } else {
        windowPositions[windowId] = {
            left: parseInt(win.style.left),
            top: parseInt(win.style.top),
            width: win.offsetWidth,
            height: win.offsetHeight
        };
        win.classList.add('maximized');
    }
}

function handleWindowAction(windowId, action) {
    switch (action) {
        case 'close': closeWindow(windowId); break;
        case 'minimize': minimizeWindow(windowId); break;
        case 'maximize': maximizeWindow(windowId); break;
    }
}

function focusWindow(windowId) {
    const win = document.getElementById('window-' + windowId);
    if (!win) return;
    windowZIndex++;
    win.style.zIndex = windowZIndex;
    activeWindow = windowId;
}

// ===================================
// Window Dragging
// ===================================
function initDragging(win, handle) {
    let isDragging = false;
    let startX, startY, startLeft, startTop;

    handle.addEventListener('mousedown', (e) => {
        if (e.target.classList.contains('window-btn')) return;
        if (win.classList.contains('maximized')) return;

        isDragging = true;
        startX = e.clientX;
        startY = e.clientY;
        startLeft = parseInt(win.style.left) || 0;
        startTop = parseInt(win.style.top) || 0;
        document.body.style.cursor = 'move';
        e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
        if (!isDragging) return;
        win.style.left = (startLeft + e.clientX - startX) + 'px';
        win.style.top = Math.max(0, startTop + e.clientY - startY) + 'px';
    });

    document.addEventListener('mouseup', () => {
        if (isDragging) {
            isDragging = false;
            document.body.style.cursor = 'default';
            const windowId = win.dataset.window;
            windowPositions[windowId] = {
                ...windowPositions[windowId],
                left: parseInt(win.style.left),
                top: parseInt(win.style.top)
            };
        }
    });
}

// ===================================
// Dock
// ===================================
function initDock() {
    const dockItems = document.querySelectorAll('.dock-item');

    dockItems.forEach(item => {
        item.addEventListener('click', () => {
            const windowId = item.dataset.window;
            if (!windowId) return;

            const win = document.getElementById('window-' + windowId);
            if (!win) return;

            if (win.classList.contains('open') && !win.classList.contains('minimized')) {
                if (activeWindow === windowId) {
                    minimizeWindow(windowId);
                } else {
                    focusWindow(windowId);
                }
            } else {
                openWindow(windowId);
            }
        });
    });
}

function updateDockIndicator(windowId, isOpen) {
    const dockItem = document.querySelector('.dock-item[data-window="' + windowId + '"]');
    if (dockItem) {
        dockItem.classList.toggle('active', isOpen);
    }
}

// ===================================
// Power Menu
// ===================================
function initPowerMenu() {
    const powerBtn = document.getElementById('power-btn');
    const powerMenu = document.getElementById('power-menu');
    const lockBtn = document.getElementById('lock-btn');
    const restartBtn = document.getElementById('restart-btn');

    if (!powerBtn || !powerMenu) return;

    powerBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        powerMenu.classList.toggle('open');
    });

    document.addEventListener('click', () => {
        powerMenu.classList.remove('open');
    });

    if (lockBtn) {
        lockBtn.addEventListener('click', () => {
            const welcomeScreen = document.getElementById('welcome-screen');
            const desktop = document.getElementById('desktop');

            desktop.classList.remove('visible');
            setTimeout(() => {
                welcomeScreen.classList.remove('hidden');
            }, 300);
            powerMenu.classList.remove('open');
        });
    }

    if (restartBtn) {
        restartBtn.addEventListener('click', () => {
            location.reload();
        });
    }
}

// ===================================
// Skill Bars Animation
// ===================================
function animateSkillBars() {
    const skillBars = document.querySelectorAll('#window-skills .skill-bar');
    skillBars.forEach(bar => {
        const level = bar.style.getPropertyValue('--level');
        bar.style.width = '0%';
        setTimeout(() => {
            bar.style.width = level;
        }, 100);
    });
}

// ===================================
// Activities Button
// ===================================
const activitiesBtn = document.getElementById('activities-btn');
if (activitiesBtn) {
    activitiesBtn.addEventListener('click', () => {
        const windows = document.querySelectorAll('.window');
        windows.forEach(win => {
            if (!win.classList.contains('open')) {
                win.classList.add('open');
                updateDockIndicator(win.dataset.window, true);
                emitWindowState(win.dataset.window, true);
            }
        });
    });
}

// ===================================
// Console Easter Egg
// ===================================
console.log('%c🚀 Sijan Shrestha Portfolio',
    'color: #E95420; font-size: 24px; font-weight: bold; background: #2C001E; padding: 10px 20px; border-radius: 8px;');
console.log('%cHand-rolled 3D: GPU compute particles, WGSL/GLSL shaders, no engine.',
    'color: #AEA79F; font-size: 12px;');


// ===================================
// 3D Scenes
// Wallpaper runs for the whole session; the viewer and the skills sphere
// only render while their window is actually on screen.
// ===================================
function init3D() {
    const wallpaperCanvas = document.getElementById('wallpaper');
    if (wallpaperCanvas && window.Wallpaper) {
        window.Wallpaper.init(wallpaperCanvas).then((scene) => {
            // Exposed as a bare function so initClickRipple doesn't need to know
            // whether the wallpaper finished loading yet.
            if (scene && scene.pulse) window.__wallpaperPulse = scene.pulse;
        });
    }

    initViewerWindow();
    initTagSphere();
}

function initViewerWindow() {
    const canvas = document.getElementById('viewer-canvas');
    if (!canvas || !window.Viewer) return;

    const backendLabel = document.getElementById('viewer-backend');
    const buttons = document.querySelectorAll('.viewer-shape');
    let scene = null;
    let wantsRunning = false;

    window.Viewer.init(canvas).then((instance) => {
        scene = instance;
        if (backendLabel) backendLabel.textContent = instance.label;
        scene.setRunning(wantsRunning);
    });

    buttons.forEach((btn) => {
        btn.addEventListener('click', () => {
            buttons.forEach((b) => b.classList.remove('active'));
            btn.classList.add('active');
            if (scene) scene.setShape(btn.dataset.shape);
        });
    });

    document.addEventListener('window:state', (e) => {
        if (e.detail.id !== 'viewer') return;
        wantsRunning = e.detail.visible;
        if (scene) scene.setRunning(wantsRunning);
    });
}

function initTagSphere() {
    const mount = document.getElementById('tag-sphere');
    if (!mount || !window.TagSphere) return;

    // Reuse the tags already in the Skills window so there is one source of truth
    const CATEGORIES = {
        'Programming Languages': 'lang',
        'AI/ML & Data': 'ai',
        'Web Development': 'web',
        'Tools & DevOps': 'tools'
    };

    const tags = [];
    document.querySelectorAll('#window-skills .skills-section').forEach((section) => {
        const heading = section.querySelector('h3');
        const cat = CATEGORIES[heading ? heading.textContent.trim() : ''] || 'lang';
        section.querySelectorAll('.skill-tag').forEach((tag) => {
            tags.push({ text: tag.textContent.trim(), cat: cat });
        });
    });

    const sphere = window.TagSphere.mount(mount, tags);
    if (!sphere) return;

    const orbit = mount.closest('.skills-orbit');
    const toggle = document.getElementById('orbit-toggle');
    let collapsed = false;
    let windowVisible = false;

    const sync = () => sphere.setRunning(windowVisible && !collapsed);

    if (toggle) {
        toggle.addEventListener('click', () => {
            collapsed = !collapsed;
            orbit.classList.toggle('collapsed', collapsed);
            toggle.textContent = collapsed ? 'Show sphere' : 'Hide sphere';
            sync();
        });
    }

    document.addEventListener('window:state', (e) => {
        if (e.detail.id !== 'skills') return;
        windowVisible = e.detail.visible;
        sync();
    });
}
