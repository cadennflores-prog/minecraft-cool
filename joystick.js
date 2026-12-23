"use strict";

// Controls for phones and tablets: a stick that appears under your thumb, big buttons, swiping to
// look around, a hotbar you can tap, and extra buttons in inventories.
// The game's own touch buttons are switched off for this. To get those back, turn on "Touch Controls"
// in the game's options (ours then step aside), or set joystick: false in config.js.
(function() {
	const isTouch = navigator.maxTouchPoints > 0 && matchMedia("(pointer: coarse)").matches;
	if(!isTouch) return;
	const root = document.documentElement;
	root.classList.add("touch");

	// The game makes only its picture fullscreen, which would hide our buttons
	const full = Element.prototype.requestFullscreen;
	if(full) {
		Element.prototype.requestFullscreen = async function() {
			await full.call(root, { navigationUI: "hide" });
			try { await screen.orientation.lock("landscape"); }catch(e) { /* not allowed on this phone */ }
		};
	}

	// Keep the screen from turning off while playing
	let wakeLock = null;
	async function keepAwake() {
		if(!navigator.wakeLock || document.visibilityState !== "visible" || (wakeLock && !wakeLock.released)) return;
		try { wakeLock = await navigator.wakeLock.request("screen"); }catch(e) { /* battery saver */ }
	}
	window.addEventListener("touchend", keepAwake, { capture: true });

	// ---- The game's own "Touch Controls" option ----
	const DONE_KEY = "ourMods.touchControls";
	const VERSION = 4903; // the settings version this game writes
	function optionsKey() {
		return (window.eaglercraftXOpts.localStorageNamespace || "_eaglercraftX") + ".g";
	}
	async function pipe(bytes, stream) {
		return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
	}
	async function readOptions() {
		const saved = localStorage.getItem(optionsKey());
		if(!saved) return "";
		return new TextDecoder().decode(await pipe(Uint8Array.from(atob(saved), function(c) { return c.charCodeAt(0); }), new DecompressionStream("gzip")));
	}
	async function setOptions(values) {
		let lines = (await readOptions()).split("\n").filter(function(l) { return l && !(l.slice(0, l.indexOf(":")) in values); });
		if(!lines.length) lines = ["version:" + VERSION]; // first visit: the game fills in everything else
		for(const k in values) lines.push(k + ":" + values[k]);
		let text = "";
		for(const b of await pipe(new TextEncoder().encode(lines.join("\n") + "\n"), new CompressionStream("gzip"))) text += String.fromCharCode(b);
		localStorage.setItem(optionsKey(), btoa(text));
	}

	const wanted = window.ourMods.joystick !== false;
	let theirs = false; // the game's own touch buttons are on
	let runSwitches = false; // the game's "Sprint: Toggle" option: each press turns running on or off
	async function checkOption() {
		try {
			const text = await readOptions();
			theirs = /^eaglerTouchControls:true/m.test(text);
			runSwitches = /^toggleSprint:true/m.test(text);
		}catch(e) { /* keep the last answer */ }
	}
	const before = window.fpsBoostReady;
	window.fpsBoostReady = (async function() { // the game waits for this before it starts
		await before;
		try {
			const done = localStorage.getItem(DONE_KEY);
			if(wanted && !done) {
				await setOptions({ eaglerTouchControls: "false", autoJump: "true", toggleSprint: "false", tutorialStep: "none" });
				localStorage.setItem(DONE_KEY, "1");
			}else if(!wanted && done) {
				await setOptions({ eaglerTouchControls: "true" });
				localStorage.removeItem(DONE_KEY);
			}
			await checkOption();
		}catch(e) {
			console.warn("Our mods: could not set up the touch controls", e);
			theirs = true;
		}
	})();
	if(!wanted) return;

	// ---- Settings ----
	const SAVE_KEY = "ourMods.touchSettings";
	const DEFAULTS = { size: 100, solid: 70, speed: 100, tap: true, follow: true, buzz: true, lefty: false };
	let set = Object.assign({}, DEFAULTS);
	let places = {}; // buttons you moved: { landscape: { jump: [x, y] } }, as parts of the screen
	try {
		const saved = JSON.parse(localStorage.getItem(SAVE_KEY) || "{}");
		for(const k in DEFAULTS) if(typeof saved[k] === typeof DEFAULTS[k]) set[k] = saved[k];
		if(saved.places && typeof saved.places === "object") places = saved.places;
	}catch(e) { /* use the normal settings */ }
	function save() {
		try { localStorage.setItem(SAVE_KEY, JSON.stringify(Object.assign({ places: places }, set))); }catch(e) { /* private browsing */ }
	}
	function buzz(ms) {
		if(set.buzz && navigator.vibrate) try { navigator.vibrate(ms || 8); }catch(e) { /* not allowed */ }
	}

	// ---- The game only turns your head while it "has the mouse". Phones have none, so say yes. ----
	let mouseUsed = false; // a real mouse plugged into a tablet still works like normal
	window.addEventListener("pointerdown", function(e) { if(e.isTrusted) mouseUsed = e.pointerType === "mouse"; }, true);
	let locked = null;
	const realLock = Element.prototype.requestPointerLock;
	const realUnlock = document.exitPointerLock;
	const lockGetter = Object.getOwnPropertyDescriptor(Document.prototype, "pointerLockElement");
	function lockChanged() {
		setTimeout(function() { document.dispatchEvent(new Event("pointerlockchange")); }, 0);
	}
	Element.prototype.requestPointerLock = function() {
		if(mouseUsed && realLock) return realLock.apply(this, arguments);
		locked = this;
		lockChanged();
		return Promise.resolve();
	};
	document.exitPointerLock = function() {
		if(locked) {
			locked = null;
			lockChanged();
		}else if(realUnlock) realUnlock.call(document);
	};
	Object.defineProperty(document, "pointerLockElement", {
		configurable: true,
		get: function() { return locked || (lockGetter ? lockGetter.get.call(document) : null); }
	});

	// After a tap, browsers also send a made-up mouse move. Right after closing a menu it would turn your head.
	for(const type of ["mousemove", "mousedown", "mouseup", "click"]) {
		window.addEventListener(type, function(e) {
			if(locked && e.isTrusted && !mouseUsed && e.target === canvas()) e.stopImmediatePropagation();
		}, true);
	}

	// ---- Sending keys and mouse buttons to the game ----
	const KEYS = {
		forward: ["KeyW", "w", 87], left: ["KeyA", "a", 65], back: ["KeyS", "s", 83], right: ["KeyD", "d", 68],
		jump: ["Space", " ", 32], sneak: ["ShiftLeft", "Shift", 16], run: ["ControlLeft", "Control", 17], bag: ["KeyE", "e", 69], chat: ["KeyT", "t", 84],
		drop: ["KeyQ", "q", 81], hands: ["KeyF", "f", 70], camera: ["F5", "F5", 116], players: ["Tab", "Tab", 9],
		debug: ["F3", "F3", 114], menu: ["Escape", "Escape", 27]
	};
	for(let i = 1; i <= 9; i++) KEYS["slot" + i] = ["Digit" + i, String(i), 48 + i];
	const down = new Set();
	function send(name, pressed) {
		const k = KEYS[name];
		const e = new KeyboardEvent(pressed ? "keydown" : "keyup", { code: k[0], key: k[1], shiftKey: name === "sneak" && pressed, bubbles: true, cancelable: true });
		Object.defineProperty(e, "which", { value: k[2] });
		Object.defineProperty(e, "keyCode", { value: k[2] });
		window.dispatchEvent(e);
	}
	function setKey(name, pressed) {
		if(down.has(name) === pressed) return;
		if(pressed) down.add(name); else down.delete(name);
		send(name, pressed);
	}
	function press(name) {
		send(name, true);
		send(name, false);
	}

	let picture = null;
	function canvas() {
		if(!picture || !picture.isConnected) picture = document.querySelector("canvas._eaglercraftX_canvas_element");
		return picture;
	}
	function mouse(type, button, x, y, more) {
		const c = canvas();
		if(!c) return;
		const at = x === undefined ? [innerWidth / 2, innerHeight / 2] : [x, y];
		c.dispatchEvent(new MouseEvent(type, Object.assign({
			button: button, buttons: type === "mouseup" ? 0 : button === 2 ? 2 : 1,
			clientX: at[0], clientY: at[1], bubbles: true, cancelable: true, view: window
		}, more)));
	}
	const HIT = 0, USE = 2;
	const mouseHeld = { 0: new Set(), 2: new Set() }; // which fingers hold each mouse button
	function hold(button, who) {
		const s = mouseHeld[button];
		if(s.has(who)) return;
		s.add(who);
		if(s.size === 1) mouse("mousedown", button);
	}
	function release(button, who) {
		const s = mouseHeld[button];
		if(s.delete(who) && !s.size) mouse("mouseup", button);
	}

	// Turning your head. Small leftovers are kept, so slow swipes are smooth too.
	let restX = 0;
	let restY = 0;
	function look(dx, dy) {
		const speed = 2.4 * set.speed / 100;
		restX += dx * speed;
		restY += dy * speed;
		const x = Math.trunc(restX);
		const y = Math.trunc(restY);
		if(!x && !y) return;
		restX -= x;
		restY -= y;
		const c = canvas();
		if(c) c.dispatchEvent(new MouseEvent("mousemove", { movementX: x, movementY: y, clientX: innerWidth / 2, clientY: innerHeight / 2, bubbles: true }));
	}

	// ---- What's on the screen ----
	function icon(paths) {
		return '<svg viewBox="0 0 24 24" aria-hidden="true">' + paths + "</svg>";
	}
	const ICONS = {
		jump: icon('<path d="M4 15l8-8 8 8"/>'),
		sneak: icon('<path d="M4 7l8 8 8-8M5 20h14"/>'),
		hit: icon('<path d="M20 4l-1 5-9 9-4-4 9-9zM4 12l8 8M7 17l-4 4"/>'),
		use: icon('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9"/>'),
		bag: icon('<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>'),
		drop: icon('<path d="M8 3h8v7H8zM12 14v7M8 17.5l4 4 4-4"/>'),
		menu: icon('<path d="M8 5v14M16 5v14"/>'),
		chat: icon('<path d="M4 5h16v11h-9l-5 4v-4H4z"/>'),
		camera: icon('<path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.5"/>'),
		more: icon('<path d="M4 7h16M4 12h16M4 17h16"/>')
	};
	// where: r/l = from the right/left edge to the middle, b/t = from the bottom/top. s = size
	const BUTTONS = {
		jump: { name: "Jump", r: 60, b: 62, s: 72 },
		hit: { name: "Attack and break", r: 142, b: 72, s: 64 },
		use: { name: "Use and place", r: 80, b: 144, s: 64 },
		sneak: { name: "Sneak", l: 186, b: 42, s: 50 },
		bag: { name: "Inventory", bar: 24, s: 40 },
		drop: { name: "Drop item", bar: 70, s: 40 },
		menu: { name: "Game menu", r: 30, t: 38, s: 40 },
		chat: { name: "Chat", r: 78, t: 38, s: 40 },
		camera: { name: "Change camera", r: 126, t: 38, s: 40 },
		more: { name: "More buttons", r: 174, t: 38, s: 40 }
	};

	const pad = document.createElement("div");
	pad.id = "touchPad";
	pad.hidden = true;
	const stick = document.createElement("div");
	stick.id = "stickBase";
	stick.innerHTML = '<div id="stickKnob"></div>';
	const knob = stick.firstChild;
	const bar = document.createElement("div");
	bar.id = "touchHotbar";
	pad.append(stick, bar);
	const els = { stick: stick };
	for(const id in BUTTONS) {
		const b = document.createElement("div");
		b.className = "touchButton";
		b.dataset.id = id;
		b.setAttribute("role", "button");
		b.setAttribute("aria-label", BUTTONS[id].name);
		b.innerHTML = ICONS[id];
		pad.append(b);
		els[id] = b;
	}
	const more = document.createElement("div");
	more.id = "touchMore";
	more.hidden = true;
	more.innerHTML = '<button type="button" data-do="hands">Swap hands</button><button type="button" data-do="players">Players (hold)</button>'
		+ '<button type="button" data-do="debug">F3 info</button><button type="button" data-do="full">Full screen</button><button type="button" data-do="settings">Controls...</button>';
	if(!full) more.querySelector('[data-do="full"]').remove(); // iPhones can't
	pad.append(more);

	// ---- Where everything goes ----
	let menuWidth = 427;
	let unit = 1;
	let radius = 60;
	let home = [90, 300];
	const spots = {};

	function kind() { return innerWidth >= innerHeight ? "landscape" : "portrait"; }
	function put(id, x, y, size) {
		const half = size / 2;
		x = Math.min(innerWidth - half - 2, Math.max(half + 2, x));
		y = Math.min(innerHeight - half - 2, Math.max(half + 2, y));
		spots[id] = [x, y];
		const s = els[id].style;
		s.width = s.height = size + "px";
		s.left = x - half + "px";
		s.top = y - half + "px";
	}
	function layOut() {
		const w = innerWidth;
		const h = innerHeight;
		const px = w / menuWidth; // one menu pixel
		unit = Math.min(1.5, Math.max(0.72, Math.min(w, h) / 390)) * set.size / 100;
		const barLeft = w / 2 - 91 * px;
		const barRight = w / 2 + 91 * px;
		bar.style.left = barLeft + "px";
		bar.style.width = 182 * px + "px";
		bar.style.height = Math.max(24 * px, 34) + "px";
		// On a tall or small screen the hotbar would be under the buttons, so move them up over it
		const lift = barLeft < 215 * unit ? 52 * px : 0;
		const moved = places[kind()] || {};
		radius = 62 * unit;
		const all = Object.assign({ stick: { l: 88, b: 84, s: 124 } }, BUTTONS);
		for(const id in all) {
			const b = all[id];
			let x, y;
			if(b.bar) {
				x = barRight + b.bar * unit;
				y = h - 22 * unit;
				if(lift) { // no room beside the hotbar
					x = w / 2 + (id === "bag" ? -24 : 24) * unit;
					y = h - lift - 22 * unit;
				}
			}else {
				x = b.l !== undefined ? b.l * unit : w - b.r * unit;
				y = b.t !== undefined ? b.t * unit : h - lift - b.b * unit;
				if(set.lefty && b.t === undefined) x = w - x;
			}
			if(moved[id]) {
				x = moved[id][0] * w;
				y = moved[id][1] * h;
			}
			put(id, x, y, b.s * unit);
		}
		home = spots.stick;
		more.style.top = 66 * unit + "px";
		root.style.setProperty("--touch-solid", String(set.solid / 100));
	}

	// ---- The stick ----
	let running = false;
	let stickFinger = null;
	let center = home;
	function setRun(on) {
		if(on === running) return;
		running = on;
		stick.classList.toggle("run", on);
		if(on) buzz();
		if(runSwitches) press("run");
		else setKey("run", on);
		if(!on && down.has("forward")) { // you keep running until you let go of forward for a moment
			send("forward", false);
			setTimeout(function() { if(down.has("forward")) send("forward", true); }, 80);
		}
	}
	function moveStick(x, y) {
		stick.style.left = x - radius + "px";
		stick.style.top = y - radius + "px";
		center = [x, y];
	}
	function steer(e) {
		const dx = e.clientX - center[0];
		const dy = e.clientY - center[1];
		const dist = Math.hypot(dx, dy);
		const pull = Math.min(1, radius * 0.7 / (dist || 1));
		knob.style.transform = "translate(" + dx * pull + "px, " + dy * pull + "px)";
		const moving = dist > radius * 0.2;
		const x = moving ? dx / dist : 0;
		const y = moving ? dy / dist : 0;
		setKey("forward", y < -0.38);
		setKey("back", y > 0.38);
		setKey("left", x < -0.38);
		setKey("right", x > 0.38);
		setRun(y < -0.7 && dist > radius * (running ? 0.9 : 1.1)); // past the edge, forward
	}
	function dropStick() {
		stickFinger = null;
		setRun(false);
		for(const k of ["forward", "back", "left", "right"]) setKey(k, false);
		knob.style.transform = "";
		stick.classList.remove("held");
		moveStick(home[0], home[1]);
	}

	// ---- Fingers ----
	const fingers = new Map(); // finger -> what it's doing
	let sneakOn = false;
	function setSneak(on) {
		sneakOn = on;
		els.sneak.classList.toggle("on", on);
		setKey("sneak", on);
	}
	function slotAt(x) {
		const r = bar.getBoundingClientRect();
		return Math.min(9, Math.max(1, Math.floor((x - r.left) / r.width * 9) + 1));
	}
	function showMore(on) {
		more.hidden = !on;
		els.more.classList.toggle("on", on);
	}

	// The game can miss very quick taps, and flying needs two of them. So every part of a tap lasts a moment.
	const jumps = [];
	let jumpFree = 0;
	function jump(on) {
		const wait = Math.max(0, jumpFree - performance.now());
		jumpFree = performance.now() + wait + 90;
		if(!wait) setKey("jump", on);
		else jumps.push(setTimeout(function() { setKey("jump", on); }, wait));
	}

	// Flying needs two presses within a quarter of a second, which is hard with a thumb. If the second tap
	// is a bit later than that, do the quick double press for you. It never counts twice.
	let lastJump = 0;
	function startJump() {
		const gap = performance.now() - lastJump;
		lastJump = performance.now();
		jump(true);
		if(gap > 170 && gap < 450) {
			jump(false);
			jump(true);
		}
	}

	const HOLD_TIME = 330;
	const MOVED = 8;
	// Finger kept still: break blocks. On a slow phone the finger's movement arrives late, so wait for
	// the next two pictures too. Otherwise a swipe could break a block by accident.
	function waitForHold(f) {
		clearTimeout(f.timer);
		f.timer = setTimeout(function() {
			requestAnimationFrame(function() {
				requestAnimationFrame(function() {
					if(f.moved || f.over || fingers.get(f.id) !== f) return;
					f.breaking = true;
					hold(HIT, f.id);
					buzz(15);
				});
			});
		}, HOLD_TIME);
	}
	function start(e) {
		const f = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, time: e.timeStamp, job: "look" };
		const button = e.target.closest(".touchButton");
		if(button) {
			f.job = button.dataset.id;
			f.el = button;
			button.classList.add("held");
			if(f.job === "jump") startJump();
			else if(f.job === "hit") hold(HIT, f.id);
			else if(f.job === "use") hold(USE, f.id);
			else if(f.job === "sneak") {
				f.was = sneakOn;
				setSneak(true);
			}else if(f.job === "drop") {
				press("drop");
				f.timer = setTimeout(function() { f.timer = setInterval(function() { press("drop"); }, 130); }, 500);
			}
			buzz();
			return f;
		}
		if(bar.contains(e.target)) {
			f.job = "slots";
			f.slot = slotAt(e.clientX);
			press("slot" + f.slot);
			buzz();
			return f;
		}
		const nearStick = Math.hypot(e.clientX - home[0], e.clientY - home[1]) < radius * 1.3;
		const side = home[0] < innerWidth / 2 ? e.clientX < innerWidth * 0.4 : e.clientX > innerWidth * 0.6;
		if(stickFinger === null && (nearStick || (set.follow && side && e.clientY > innerHeight * 0.38))) {
			f.job = "stick";
			stickFinger = f.id;
			stick.classList.add("held");
			if(set.follow) moveStick(e.clientX, e.clientY);
			else center = home;
			steer(e);
			return f;
		}
		if(set.tap) waitForHold(f);
		return f;
	}
	function move(f, e) {
		const dx = e.clientX - f.x;
		const dy = e.clientY - f.y;
		f.x = e.clientX;
		f.y = e.clientY;
		if(f.job === "stick") steer(e);
		else if(f.job === "slots") {
			const n = slotAt(e.clientX);
			if(n === f.slot) return;
			f.slot = n;
			press("slot" + n);
			buzz();
		}else if(f.job === "look" || f.job === "hit" || f.job === "use" || f.job === "jump") {
			if(!f.moved && Math.hypot(f.x - f.x0, f.y - f.y0) > (f.job === "look" ? MOVED : MOVED * 1.5)) {
				f.moved = true;
				if(f.job === "look" && !f.breaking) clearTimeout(f.timer);
			}
			if(f.moved || f.job === "look") look(dx, dy); // you can look around while holding a button
		}
	}
	function end(f, cancelled, e) {
		f.over = true;
		clearTimeout(f.timer);
		clearInterval(f.timer);
		if(f.el) f.el.classList.remove("held");
		if(f.job === "stick") dropStick();
		else if(f.job === "jump") jump(false);
		else if(f.job === "hit") release(HIT, f.id);
		else if(f.job === "use") release(USE, f.id);
		else if(f.job === "sneak") {
			// Quick tap: stays on until the next tap. Holding: only while you hold.
			if(f.was || cancelled || e.timeStamp - f.time > 350) setSneak(false);
		}else if(f.job === "look") {
			if(f.breaking) release(HIT, f.id);
			else if(!cancelled && set.tap && !f.moved && e.timeStamp - f.time < HOLD_TIME) {
				hold(USE, "tap");
				setTimeout(function() { release(USE, "tap"); }, 60);
			}
		}else if(!cancelled) {
			if(f.job === "more") showMore(more.hidden);
			else if(["bag", "chat", "camera", "menu"].includes(f.job)) press(f.job);
		}
	}
	function letGo() {
		for(const f of fingers.values()) end(f, true);
		fingers.clear();
		jumps.splice(0).forEach(clearTimeout);
		dropStick();
		setSneak(false);
		for(const button of [HIT, USE]) for(const who of Array.from(mouseHeld[button])) release(button, who);
		for(const k of Array.from(down)) setKey(k, false);
		showMore(false);
	}

	pad.addEventListener("pointerdown", function(e) {
		if(more.contains(e.target)) return;
		e.preventDefault();
		if(!more.hidden && !e.target.closest('[data-id="more"]')) showMore(false);
		try { pad.setPointerCapture(e.pointerId); }catch(err) { /* finger already lifted */ }
		if(!fingers.has(e.pointerId)) fingers.set(e.pointerId, start(e));
	});
	pad.addEventListener("pointermove", function(e) {
		const f = fingers.get(e.pointerId);
		if(f) move(f, e);
	});
	for(const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
		pad.addEventListener(type, function(e) {
			const f = fingers.get(e.pointerId);
			if(!f) return;
			fingers.delete(e.pointerId);
			end(f, type !== "pointerup", e);
		});
	}
	// Stops double-tap zoom, the long-press menu, and a second made-up mouse click after each tap
	for(const type of ["touchstart", "touchmove", "touchend"]) {
		pad.addEventListener(type, function(e) {
			if(e.cancelable && !more.contains(e.target)) e.preventDefault();
		}, { passive: false });
	}
	pad.addEventListener("contextmenu", function(e) { e.preventDefault(); });

	more.addEventListener("click", function(e) {
		const what = e.target.dataset.do;
		if(!what || what === "players") return;
		showMore(false);
		if(what === "full") {
			if(document.fullscreenElement) document.exitFullscreen();
			else root.requestFullscreen().catch(function() { /* not allowed */ });
		}else if(what === "settings") {
			openWhenPaused = true;
			press("menu");
		}else press(what);
	});
	const players = more.querySelector('[data-do="players"]');
	players.addEventListener("pointerdown", function() { setKey("players", true); });
	for(const type of ["pointerup", "pointercancel", "pointerleave"]) players.addEventListener(type, function() { setKey("players", false); });

	// ---- Inventories: close, quick move (like Shift + click) and split (like right click) ----
	const chest = document.createElement("div");
	chest.id = "touchChest";
	chest.hidden = true;
	chest.innerHTML = '<div id="touchCatch" hidden></div><div id="touchChestBar"><button type="button" data-do="close" aria-label="Close">X</button>'
		+ '<button type="button" data-do="quick" aria-pressed="false">Quick<br>move</button><button type="button" data-do="half" aria-pressed="false">Split /<br>place 1</button></div>';
	const catcher = chest.firstChild;
	let mode = "";
	function setMode(m) {
		mode = m;
		catcher.hidden = !m;
		for(const b of chest.querySelectorAll("[aria-pressed]")) b.setAttribute("aria-pressed", String(b.dataset.do === m));
	}
	chest.addEventListener("click", function(e) {
		const b = e.target.closest("button");
		if(!b) return;
		buzz();
		if(b.dataset.do === "close") press("menu");
		else setMode(mode === b.dataset.do ? "" : b.dataset.do);
	});
	let catchFinger = null;
	function chestMouse(type, e) {
		mouse(type, mode === "half" ? USE : HIT, e.clientX, e.clientY, { shiftKey: mode === "quick" });
	}
	catcher.addEventListener("pointerdown", function(e) {
		e.preventDefault();
		if(catchFinger !== null) return;
		catchFinger = e.pointerId;
		try { catcher.setPointerCapture(e.pointerId); }catch(err) { /* finger already lifted */ }
		if(mode === "quick") setKey("sneak", true);
		mouse("mousemove", 0, e.clientX, e.clientY, { buttons: 0 });
		setTimeout(function() { chestMouse("mousedown", e); }, 30); // the game has to see where the finger is first
	});
	catcher.addEventListener("pointermove", function(e) {
		if(e.pointerId === catchFinger) mouse("mousemove", 0, e.clientX, e.clientY, { buttons: mode === "half" ? 2 : 1, shiftKey: mode === "quick" });
	});
	for(const type of ["pointerup", "pointercancel"]) {
		catcher.addEventListener(type, function(e) {
			if(e.pointerId !== catchFinger) return;
			catchFinger = null;
			setTimeout(function() {
				chestMouse("mouseup", e);
				setTimeout(function() { setKey("sneak", false); }, 60);
			}, 60);
		});
	}
	for(const type of ["touchstart", "touchend"]) catcher.addEventListener(type, function(e) { if(e.cancelable) e.preventDefault(); }, { passive: false });

	// ---- Settings box, on the game menu so nothing can hurt you while you change things ----
	let openWhenPaused = false;
	const gear = document.createElement("button");
	gear.type = "button";
	gear.id = "touchGear";
	gear.textContent = "Touch controls";
	gear.hidden = true;
	const box = document.createElement("div");
	box.id = "touchBox";
	box.hidden = true;
	box.innerHTML = '<div role="dialog" aria-label="Touch controls"><h2>Touch controls</h2>'
		+ '<label>Button size<input type="range" data-set="size" min="70" max="140" step="5"><output></output></label>'
		+ '<label>Button visibility<input type="range" data-set="solid" min="20" max="100" step="5"><output></output></label>'
		+ '<label>Look speed<input type="range" data-set="speed" min="30" max="250" step="10"><output></output></label>'
		+ '<label><input type="checkbox" data-set="tap">Tap to place or use, hold to break</label>'
		+ '<label><input type="checkbox" data-set="follow">Stick appears under your thumb</label>'
		+ '<label><input type="checkbox" data-set="buzz">Vibrate when you press</label>'
		+ '<label><input type="checkbox" data-set="lefty">Left-handed (swap sides)</label>'
		+ '<p><button type="button" data-do="move">Move buttons</button><button type="button" data-do="reset">Reset all</button><button type="button" data-do="done">Done</button></p></div>';
	if(!navigator.vibrate) box.querySelector('[data-set="buzz"]').parentNode.remove();
	const editBar = document.createElement("div");
	editBar.id = "touchEdit";
	editBar.hidden = true;
	editBar.innerHTML = '<span>Drag the buttons where you want them</span><button type="button" data-do="back">Put back</button><button type="button" data-do="saved">Done</button>';

	function fillBox() {
		for(const i of box.querySelectorAll("[data-set]")) {
			const v = set[i.dataset.set];
			if(i.type === "checkbox") i.checked = v;
			else {
				i.value = v;
				i.nextSibling.textContent = v + "%";
			}
		}
	}
	box.addEventListener("input", function(e) {
		const i = e.target;
		if(!(i.dataset.set in set)) return;
		set[i.dataset.set] = i.type === "checkbox" ? i.checked : Number(i.value);
		if(i.type === "range") i.nextSibling.textContent = i.value + "%";
		save();
		layOut();
	});
	box.addEventListener("click", function(e) {
		const what = e.target.dataset.do;
		if(what === "done" || e.target === box) box.hidden = true;
		else if(what === "move") {
			box.hidden = true;
			edit(true);
		}else if(what === "reset") {
			set = Object.assign({}, DEFAULTS);
			places = {};
			save();
			layOut();
			fillBox();
		}
	});
	gear.addEventListener("click", function() {
		fillBox();
		box.hidden = false;
	});

	// Moving buttons: the same buttons, shown over the game menu
	const editor = document.createElement("div");
	editor.id = "touchEditor";
	editor.hidden = true;
	function edit(on) {
		editor.hidden = editBar.hidden = !on;
		if(!on) {
			for(const id in els) pad.append(els[id]);
			pad.append(more);
			return;
		}
		layOut();
		for(const id in els) editor.append(els[id]);
		editor.append(editBar);
	}
	let grabbed = null;
	editor.addEventListener("pointerdown", function(e) {
		const el = e.target.closest(".touchButton, #stickBase");
		if(!el || grabbed) return;
		e.preventDefault();
		const id = el.dataset.id || "stick";
		grabbed = { finger: e.pointerId, id: id, dx: spots[id][0] - e.clientX, dy: spots[id][1] - e.clientY };
		try { editor.setPointerCapture(e.pointerId); }catch(err) { /* finger already lifted */ }
		el.classList.add("held");
	});
	editor.addEventListener("pointermove", function(e) {
		if(grabbed && e.pointerId === grabbed.finger) put(grabbed.id, e.clientX + grabbed.dx, e.clientY + grabbed.dy, els[grabbed.id].offsetWidth);
	});
	for(const type of ["pointerup", "pointercancel"]) {
		editor.addEventListener(type, function(e) {
			if(!grabbed || e.pointerId !== grabbed.finger) return;
			els[grabbed.id].classList.remove("held");
			const mine = places[kind()] || (places[kind()] = {});
			const at = spots[grabbed.id];
			mine[grabbed.id] = [Math.round(at[0] / innerWidth * 1000) / 1000, Math.round(at[1] / innerHeight * 1000) / 1000];
			grabbed = null;
			save();
			home = spots.stick;
		});
	}
	editBar.addEventListener("click", function(e) {
		if(e.target.dataset.do === "back") {
			delete places[kind()];
			save();
			layOut();
		}else if(e.target.dataset.do === "saved") edit(false);
	});

	// ---- Show the right things for each screen ----
	let started = false;
	let now = "loading";
	function show() {
		const playing = started && now === "" && !theirs;
		if(!playing) letGo();
		pad.hidden = !playing;
		const paused = now === "PauseScreen" && !theirs;
		gear.hidden = !paused;
		if(!paused) {
			box.hidden = true;
			if(!editor.hidden) edit(false);
		}
		const items = inventory && !theirs;
		const chat = /^(In\w*)?ChatScreen$/.test(now) && !theirs;
		chest.hidden = !(items || chat);
		chest.classList.toggle("onlyClose", chat);
		if(!items) setMode("");
		if(paused && openWhenPaused) gear.click();
		openWhenPaused = false;
	}
	let inventory = false;
	window.ourScreenHooks.push(function(screen, width) {
		if(!pad.isConnected) document.body.append(pad, chest, gear, box, editor);
		if(screen) started = true;
		menuWidth = width || menuWidth;
		const was = now;
		now = screen ? screen.split(".").pop() : started ? "" : now;
		inventory = !!screen && /\.screens\.inventory\.\w+$/.test(screen) && !/Sign|Book|CommandBlock|Structure|Jigsaw|TestBlock|TestInstance/.test(now);
		layOut();
		if(stickFinger === null) moveStick(home[0], home[1]);
		show();
		// Coming back from the options: see whether the game's own buttons were turned on or off
		if(was !== now && now === "") checkOption().then(show);
	});
	window.addEventListener("resize", function() { setTimeout(function() { letGo(); layOut(); moveStick(home[0], home[1]); }, 50); });
	window.addEventListener("blur", letGo);
	document.addEventListener("visibilitychange", letGo);
})();
