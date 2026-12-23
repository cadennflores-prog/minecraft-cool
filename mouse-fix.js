"use strict";

// Fixes the view jumping back when you look around fast (computers, mostly Windows).
// While you play, the browser hides the mouse and keeps moving it back to the middle of the window.
// If you move fast, that move can be mistaken for yours.
(function() {
	if(window.ourMods.smoothMouse === false || typeof Element.prototype.requestPointerLock !== "function") return;

	// 1. Ask for the mouse's own movement, like PC games do, so moving it back is never counted.
	const lock = Element.prototype.requestPointerLock;
	let supported = true;
	let raw = false; // the browser really gave us the mouse's own movement
	Element.prototype.requestPointerLock = function() {
		if(!supported) return lock.call(this);
		const element = this;
		let result;
		try {
			result = lock.call(this, { unadjustedMovement: true });
		}catch(e) {
			supported = false;
			return lock.call(this);
		}
		if(!result || typeof result.catch !== "function") return result;
		return result.then(function() { raw = true; }, function(e) {
			if(!e || e.name !== "NotSupportedError") throw e;
			supported = false; // not on this computer: use the normal way
			return lock.call(element);
		});
	};

	// 2. Where that isn't possible, leave out the fake jumps: one huge move that is far bigger than
	// anything just before it and goes the other way, or that comes the moment the mouse is caught.
	// It has to be very clear, so a real quick turn is never lost.
	let recent = []; // the last real moves: { x, y, size, time }
	let caughtAt = -1000;
	let skipped = 0; // in a row
	document.addEventListener("pointerlockchange", function() {
		recent = [];
		skipped = 0;
		caughtAt = performance.now();
	});
	function isHalf(move, whole) {
		return Math.abs(Math.abs(move) - whole / 2) < whole * 0.1;
	}
	function isFake(x, y, size, now) {
		// A fake jump is about half the window. Smaller moves are never touched.
		if(size < Math.min(window.innerWidth, window.innerHeight) * 0.4 || skipped >= 2) return false;
		if(now - caughtAt < 150) return true;
		recent = recent.filter(function(m) { return now - m.time < 250; });
		if(recent.length < 2) return false;
		// When the game is slow, a real turn can look this big too. Then it must also be half the window.
		if(now - recent[recent.length - 1].time > 25 && !isHalf(x, window.innerWidth) && !isHalf(y, window.innerHeight)) return false;
		let sumX = 0, sumY = 0, biggest = 0;
		for(const m of recent) {
			sumX += m.x;
			sumY += m.y;
			biggest = Math.max(biggest, m.size);
		}
		return size > biggest * 5 && x * sumX + y * sumY < 0;
	}
	window.addEventListener("mousemove", function(e) {
		if(raw || !document.pointerLockElement) return;
		const x = e.movementX || 0, y = e.movementY || 0;
		const size = Math.hypot(x, y), now = performance.now();
		if(isFake(x, y, size, now)) {
			skipped++;
			e.stopImmediatePropagation();
			return;
		}
		skipped = 0;
		recent.push({ x: x, y: y, size: size, time: now });
		if(recent.length > 8) recent.shift();
	}, true);
})();
