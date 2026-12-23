"use strict";

// Repairs for Java shader packs (Options > Video Settings > Quality > Shader Packs).
// The game can load them, but gets a few things wrong. With shaders off, nothing here
// changes how the game looks.
(function() {
	if(window.ourMods.shaderFix === false || typeof WebGL2RenderingContext !== "function") return;
	const gl2 = WebGL2RenderingContext.prototype;

	// 1. White fog: the game never draws the shadow map, so a pack thinks sunlight is everywhere,
	// even inside the ground, and its light shafts cover the whole screen. Leave the shafts out.
	const SHAFTS = /\bvec([34])\s+(GetVolumetricLight|GetVolumetricLighting|GetLightShafts|getVolumetricRays|getVolumetricLight)\s*\([^(){};]*\)\s*\{/g;
	const shaderSource = gl2.shaderSource;
	gl2.shaderSource = function(shader, text) {
		if(typeof text === "string" && text.includes("gbufferProjection")) {
			packShaders.add(shader);
			text = text.replace(SHAFTS, function(start, size) { return start + " return vec" + size + "(0.0);"; });
		}
		return shaderSource.call(this, shader, text);
	};

	// 2. Blurry blocks and missing worlds: a "sampler" tells the graphics card how to read a picture
	// (sharp or smooth, normal or shadow). Packs often get the wrong one from the game. Just before a
	// pack draws, swap in a corrected copy, and put the game's own back afterwards.
	const BLOCKS = /^(tex|texture|gtexture|gcolor)$/;
	const programs = new WeakMap(); // program -> { pictures: [what each picture needs], slots: name -> slot }
	const units = []; // the sampler the game attached to each slot
	const swapped = new Set(); // slots that hold one of our copies now
	const copies = new WeakMap(); // the game's sampler -> our copies of it
	let program = null, info = null, checked = false;

	const bindSampler = gl2.bindSampler;
	gl2.bindSampler = function(unit, sampler) {
		units[unit] = sampler;
		swapped.delete(unit);
		checked = false;
		return bindSampler.call(this, unit, sampler);
	};
	function copyOf(gl, sampler, kind) {
		let mine = copies.get(sampler);
		if(!mine) copies.set(sampler, mine = {});
		if(mine[kind]) return mine[kind];
		const c = mine[kind] = gl.createSampler();
		for(const name of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R, gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER, gl.TEXTURE_COMPARE_MODE, gl.TEXTURE_COMPARE_FUNC]) {
			gl.samplerParameteri(c, name, gl.getSamplerParameter(sampler, name));
		}
		for(const name of [gl.TEXTURE_MIN_LOD, gl.TEXTURE_MAX_LOD]) gl.samplerParameterf(c, name, gl.getSamplerParameter(sampler, name));
		gl.samplerParameteri(c, gl.TEXTURE_COMPARE_MODE, kind === "shadow" ? gl.COMPARE_REF_TO_TEXTURE : gl.NONE);
		if(kind === "shadow") gl.samplerParameteri(c, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
		if(kind === "sharp") {
			const small = gl.getSamplerParameter(sampler, gl.TEXTURE_MIN_FILTER);
			gl.samplerParameteri(c, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			gl.samplerParameteri(c, gl.TEXTURE_MIN_FILTER, small === gl.LINEAR ? gl.NEAREST : small === gl.LINEAR_MIPMAP_LINEAR ? gl.NEAREST_MIPMAP_LINEAR : small);
		}
		return c;
	}
	const isShadow = new WeakMap(); // sampler -> is it the shadow kind
	const samplerParameteri = gl2.samplerParameteri;
	gl2.samplerParameteri = function(sampler, name, value) {
		if(name === this.TEXTURE_COMPARE_MODE && sampler) isShadow.set(sampler, value === this.COMPARE_REF_TO_TEXTURE);
		return samplerParameteri.call(this, sampler, name, value);
	};
	function findPictures(gl) {
		const list = [];
		for(let i = 0, n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i < n; ++i) {
			const u = gl.getActiveUniform(program, i);
			if(u.type !== gl.SAMPLER_2D && u.type !== gl.SAMPLER_2D_SHADOW) continue;
			list.push({ shadow: u.type === gl.SAMPLER_2D_SHADOW, blocks: BLOCKS.test(u.name), unit: info.slots[u.name] || 0, name: u.name });
		}
		return list;
	}
	function check(gl) {
		checked = true;
		if(!info.pictures) info.pictures = findPictures(gl);
		for(const p of info.pictures) {
			const sampler = units[p.unit];
			if(!sampler) continue;
			const shadow = isShadow.get(sampler) === true;
			const kind = p.shadow ? (shadow ? "" : "shadow") : p.blocks ? "sharp" : shadow ? "plain" : "";
			if(!kind) continue;
			bindSampler.call(gl, p.unit, copyOf(gl, sampler, kind));
			swapped.add(p.unit);
		}
	}
	function putBack(gl) {
		for(const unit of swapped) bindSampler.call(gl, unit, units[unit] || null);
		swapped.clear();
	}
	for(const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"]) {
		const draw = gl2[name];
		gl2[name] = function(a, b, c, d, e) {
			if(info && !checked) check(this);
			return draw.call(this, a, b, c, d, e);
		};
	}
	const names = new WeakMap(); // place in a program -> its name
	const uniform1i = gl2.uniform1i;
	gl2.uniform1i = function(place, value) {
		uniform1i.call(this, place, value);
		// Remember which slot each picture uses. Asking the graphics card instead is very slow.
		const name = info && place && names.get(place);
		if(!name || info.slots[name] === value) return;
		info.slots[name] = value;
		if(!info.pictures) return;
		for(const p of info.pictures) if(p.name === name) { p.unit = value; checked = false; }
	};
	let told = 0; // tells fps-boost.js once a pack has finished loading
	const packShaders = new WeakSet();
	const attachShader = gl2.attachShader;
	gl2.attachShader = function(p, shader) {
		if(packShaders.has(shader)) {
			programs.set(p, { pictures: null, slots: {} });
			clearTimeout(told);
			told = setTimeout(function() { window.dispatchEvent(new Event("ourShadersChanged")); }, 1000);
		}
		return attachShader.call(this, p, shader);
	};

	// 3. Still water, and a screen that stays black: the game always tells packs that no time has passed.
	// Send the real time instead.
	const clocks = new WeakMap(); // place in a program -> which clock it is
	const getUniformLocation = gl2.getUniformLocation;
	gl2.getUniformLocation = function(program, name) {
		const place = getUniformLocation.call(this, program, name);
		if(place) names.set(place, name);
		if(place && (name === "frameTimeCounter" || name === "frameTime")) {
			clocks.set(place, name);
			own.set(program, Object.assign(own.get(program) || {}, { [name]: place }));
			if(!ticking) { ticking = true; requestAnimationFrame(tick); }
		}
		return place;
	};
	const own = new WeakMap(); // program -> its clocks
	let ticking = false, lastTick = 0, frameTime = 0.016;
	function tick(now) {
		requestAnimationFrame(tick);
		if(lastTick) frameTime = Math.min(1, Math.max(0.001, (now - lastTick) / 1000));
		lastTick = now;
	}
	const uniform1f = gl2.uniform1f;
	function clockValue(name) {
		return name === "frameTime" ? frameTime : performance.now() / 1000 % 3600;
	}
	gl2.uniform1f = function(place, value) {
		const name = value === 0 && place && clocks.get(place);
		return uniform1f.call(this, place, name ? clockValue(name) : value);
	};
	const useProgram = gl2.useProgram;
	gl2.useProgram = function(p) {
		if(swapped.size) putBack(this);
		program = p;
		info = p && programs.get(p) || null;
		checked = false;
		useProgram.call(this, p);
		const mine = p && own.get(p);
		if(mine) for(const name in mine) uniform1f.call(this, mine[name], clockValue(name));
	};

	// 4. The ground (or the whole world) goes missing: when the window or the picture gets a new size, the
	// game throws away its big pictures and makes new ones, but packs can keep drawing into the old ones.
	// When a new picture takes the place of an old one, connect it everywhere the old one was.
	const frames = new Map(); // framebuffer -> { attachment: [kind, picture, level] }
	const formats = new WeakMap(); // picture -> its format
	const connected = new WeakSet(); // pictures that were ever part of a framebuffer
	let gone = []; // pictures thrown away just now: { picture, format, time }

	const framebufferTexture2D = gl2.framebufferTexture2D;
	gl2.framebufferTexture2D = function(target, attachment, kind, picture, level) {
		framebufferTexture2D.call(this, target, attachment, kind, picture, level);
		const frame = target === this.READ_FRAMEBUFFER ? readFrame : drawFrame;
		if(!frame) return;
		let parts = frames.get(frame);
		if(!parts) frames.set(frame, parts = {});
		if(!picture) { delete parts[attachment]; return; }
		parts[attachment] = [kind, picture, level];
		connected.add(picture);
	};
	let drawFrame = null, readFrame = null;
	const bindFramebuffer = gl2.bindFramebuffer;
	gl2.bindFramebuffer = function(target, frame) {
		if(target !== this.READ_FRAMEBUFFER) drawFrame = frame;
		if(target !== this.DRAW_FRAMEBUFFER) readFrame = frame;
		return bindFramebuffer.call(this, target, frame);
	};
	const deleteFramebuffer = gl2.deleteFramebuffer;
	gl2.deleteFramebuffer = function(frame) {
		frames.delete(frame);
		if(drawFrame === frame) drawFrame = null;
		if(readFrame === frame) readFrame = null;
		return deleteFramebuffer.call(this, frame);
	};
	const deleteTexture = gl2.deleteTexture;
	gl2.deleteTexture = function(picture) {
		if(picture && connected.has(picture) && formats.has(picture)) {
			gone.push({ picture: picture, format: formats.get(picture), time: performance.now() });
		}
		return deleteTexture.call(this, picture);
	};
	function made(gl, format) {
		const picture = gl.getParameter(gl.TEXTURE_BINDING_2D);
		if(!picture || formats.has(picture)) return;
		formats.set(picture, format);
		if(!gone.length) return;
		const now = performance.now();
		gone = gone.filter(function(g) { return now - g.time < 200; });
		const i = gone.findIndex(function(g) { return g.format === format; });
		if(i >= 0) connect(gl, gone.splice(i, 1)[0].picture, picture);
	}
	function connect(gl, old, picture) {
		let moved = false;
		for(const [frame, parts] of frames) {
			for(const attachment in parts) {
				const part = parts[attachment];
				if(part[1] !== old) continue;
				bindFramebuffer.call(gl, gl.DRAW_FRAMEBUFFER, frame);
				framebufferTexture2D.call(gl, gl.DRAW_FRAMEBUFFER, Number(attachment), part[0], picture, part[2]);
				part[1] = picture;
				moved = true;
			}
		}
		if(!moved) return;
		connected.add(picture);
		bindFramebuffer.call(gl, gl.DRAW_FRAMEBUFFER, drawFrame);
	}
	const texImage2D = gl2.texImage2D;
	gl2.texImage2D = function(target, level, format) {
		const result = texImage2D.apply(this, arguments);
		if(target === this.TEXTURE_2D && level === 0) made(this, format);
		return result;
	};
	const texStorage2D = gl2.texStorage2D;
	gl2.texStorage2D = function(target, levels, format) {
		const result = texStorage2D.apply(this, arguments);
		if(target === this.TEXTURE_2D) made(this, format);
		return result;
	};
})();
