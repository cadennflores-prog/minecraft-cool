"use strict";

// Animated mob packs, like Fresh Animations. In Java they need OptiFine, or the mods Entity Model
// Features and Entity Texture Features. Those can't run in a browser, but this game has its own way to
// show animated models. This turns one into the other when you import the pack on the Mods screen.
(function() {
	if(window.ourMods.jarMods === false) return;

	// Mobs that can be done: [the game's picture, names of the model file, parts that start turned (degrees)]
	const TURNED_BODY = { body: [90, 0, 0] };
	const MOBS = {
		allay: ["allay/allay"], armadillo: ["armadillo/armadillo"], bat: ["bat/bat"], bee: ["bee/bee"], blaze: ["blaze/blaze"],
		cave_spider: ["spider/cave_spider"], chicken: ["chicken/chicken_temperate"], cow: ["cow/cow_temperate", "cow", TURNED_BODY],
		creaking: ["creaking/creaking"], creeper: ["creeper/creeper"], dolphin: ["dolphin/dolphin"], drowned: ["zombie/drowned"],
		enderman: ["enderman/enderman"], endermite: ["endermite/endermite"], ghast: ["ghast/ghast"], glow_squid: ["squid/glow_squid"],
		goat: ["goat/goat"], hoglin: ["hoglin/hoglin"], husk: ["zombie/husk"], iron_golem: ["iron_golem/iron_golem"],
		phantom: ["phantom/phantom"], pig: ["pig/pig_temperate", "pig", TURNED_BODY], polar_bear: ["bear/polarbear", "polar_bear", TURNED_BODY],
		ravager: ["illager/ravager", "ravager", TURNED_BODY], silverfish: ["silverfish/silverfish"], sniffer: ["sniffer/sniffer"], spider: ["spider/spider"],
		squid: ["squid/squid"], strider: ["strider/strider"], turtle: ["turtle/turtle", "turtle", { body: [90, 0, 0], body2: [90, 0, 0] }],
		warden: ["warden/warden"], witch: ["witch/witch"], zoglin: ["hoglin/zoglin"], zombie: ["zombie/zombie"]
	};
	const EYES = { spider: "spider/spider_eyes", cave_spider: "spider/spider_eyes", enderman: "enderman/enderman_eyes", phantom: "phantom/phantom_eyes", creaking: "creaking/creaking_eyes" };
	const SIZE = { cave_spider: 0.7, ghast: 4.5, husk: 1.0625 };
	// Parts that hang on another part and move with it
	const HANGS_ON = { headwear: "head", hat: "head", nose: "head", left_ear: "head", right_ear: "head", left_horn: "head", right_horn: "head", bill: "head", chin: "head", jaw: "head", lower_beak: "head", left_antenna: "torso", right_antenna: "torso", stinger: "torso", torso: "body", jacket: "body", left_wing_tip: "left_wing", right_wing_tip: "right_wing", outer_left_wing: "left_wing", outer_right_wing: "right_wing", tail2: "tail", tail_fin: "tail" };

	// ---- The game's own mob pictures. They go by once, while the game starts, so keep them. ----
	const pictures = new Map();
	function keepPictures(bytes) {
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), letters = new TextDecoder();
		const wanted = new Set(Object.values(MOBS).map(function(m) { return m[0]; }).concat(Object.values(EYES)));
		let at = 0;
		const isFile = function(i) { return bytes[i] === 62 && bytes[i + 1] === 70 && bytes[i + 2] === 73 && bytes[i + 3] === 76 && bytes[i + 4] === 69; }; // >FILE
		while(at < bytes.length && at < 5000 && !isFile(at)) at++;
		while(at < bytes.length && isFile(at)) {
			const nameLength = bytes[at + 5], name = letters.decode(bytes.subarray(at + 6, at + 6 + nameLength));
			at += 6 + nameLength;
			const size = view.getUint32(at);
			const m = name.match(/^assets\/minecraft\/textures\/entity\/(.+)\.png$/);
			if(m && wanted.has(m[1])) pictures.set(m[1], bytes.slice(at + 8, at + 4 + size - 1));
			at += 4 + size;
		}
	}
	const fetchBefore = window.fetch;
	window.fetch = function(input) {
		const result = fetchBefore.apply(this, arguments);
		if(!/^eagler-inline-payload:\/\/assets\.epk/.test(String(input && input.url || input))) return result;
		window.fetch = window.fetch === ours ? fetchBefore : window.fetch;
		return result.then(async function(response) {
			try { keepPictures(new Uint8Array(await response.clone().arrayBuffer())); }catch(e) { console.warn("Mob packs: no pictures", e); }
			return response;
		});
	};
	const ours = window.fetch;

	// ---- Turning the pack's math into the kind this game reads ----
	const RAD = "57.29577951";
	const VALUES = {
		limb_swing: "q.limb_swing", limb_speed: "q.limb_swing_amount", age: "(q.life_time*20)", time: "v.our_time", head_pitch: "q.head_x_rotation", head_yaw: "q.head_y_rotation",
		hurt_time: "q.hurt_time", death_time: "q.death_ticks", swing_progress: "q.attack_time", swing_progress_right: "q.attack_time", swing_progress_left: "0", frame_time: "v.our_step", frame_counter: "v.our_frame", health: "q.health", max_health: "q.max_health",
		rot_y: "(q.body_y_rotation/" + RAD + ")", id: "v.our_id", day_time: "(q.time_of_day*24000)", day_count: "q.day", distance: "q.distance_from_camera", pi: "3.14159265", e: "2.71828183",
		true: "1", false: "0", is_alive: "q.is_alive", is_burning: "q.is_on_fire", is_child: "q.is_baby", is_hurt: "(q.hurt_time>0)", is_in_water: "q.is_in_water", is_wet: "q.is_in_water_or_rain", is_in_lava: "q.is_in_lava",
		is_on_ground: "q.is_on_ground", is_ridden: "q.has_rider", is_riding: "q.is_riding", is_aggressive: "(q.is_angry||q.is_attacking)", is_swimming: "q.is_swimming", is_using_item: "q.is_using_item", is_sprinting: "q.is_sprinting", is_sneaking: "q.is_sneaking"
	};
	const clean = function(name) { return name.toLowerCase().replace(/[^a-z0-9_]/g, "_"); };

	function makeMath(partValue, missing) { // partValue(name, "rx") -> the variable that holds it, or null
		let steps = [], count = 0;
		const once = function(code) { // used more than once below: work it out first
			if(/^(-?[\d.]+|[a-z]+\.[a-z0-9_]+)$/.test(code)) return code;
			const name = "v.our_t" + count++;
			steps.push(name + "=" + code + ";");
			return name;
		};
		const fold = function(list, how) { return list.reduce(function(a, b) { return "math." + how + "(" + a + "," + b + ")"; }); };
		const CALLS = {
			sin: function(x) { return "math.sin(" + x + "*" + RAD + ")"; }, cos: function(x) { return "math.cos(" + x + "*" + RAD + ")"; },
			tan: function(x) { x = once(x); return "(math.sin(" + x + "*" + RAD + ")/math.cos(" + x + "*" + RAD + "))"; },
			asin: function(x) { return "(math.asin(" + x + ")/" + RAD + ")"; }, acos: function(x) { return "(math.acos(" + x + ")/" + RAD + ")"; }, atan: function(x) { return "(math.atan(" + x + ")/" + RAD + ")"; }, atan2: function(y, x) { return "(math.atan2(" + y + "," + x + ")/" + RAD + ")"; },
			torad: function(x) { return "(" + x + "/" + RAD + ")"; }, todeg: function(x) { return "(" + x + "*" + RAD + ")"; },
			min: function() { return fold([...arguments], "min"); }, max: function() { return fold([...arguments], "max"); }, clamp: function(x, a, b) { return "math.clamp(" + x + "," + a + "," + b + ")"; },
			abs: function(x) { return "math.abs(" + x + ")"; }, floor: function(x) { return "math.floor(" + x + ")"; }, ceil: function(x) { return "math.ceil(" + x + ")"; }, round: function(x) { return "math.floor(" + x + "+0.5)"; }, exp: function(x) { return "math.exp(" + x + ")"; },
			frac: function(x) { x = once(x); return "(" + x + "-math.floor(" + x + "))"; }, log: function(x) { return "math.ln(" + x + ")"; }, pow: function(x, y) { return "math.pow(" + x + "," + y + ")"; }, sqrt: function(x) { return "math.sqrt(" + x + ")"; },
			random: function(seed) { return seed === undefined ? "math.random(0,1)" : CALLS.frac("(math.sin((" + seed + "*12.9898+78.233)*" + RAD + ")*43758.5453)"); },
			signum: function(x) { x = once(x); return "(" + x + ">0?1:(" + x + "<0?(-1):0))"; },
			fmod: function(x, y) { x = once(x); y = once(y); return "(" + x + "-" + y + "*math.floor(" + x + "/" + y + "))"; },
			lerp: function(k, x, y) { x = once(x); return "(" + x + "+(" + y + "-" + x + ")*" + k + ")"; },
			between: function(x, a, b) { x = once(x); return "(" + x + ">=" + a + "&&" + x + "<=" + b + ")"; }, equals: function(x, y, e) { return "(math.abs(" + x + "-" + y + ")<=" + (e || "0") + ")"; },
			in: function(x, ...list) { x = once(x); return "(" + list.map(function(v) { return x + "==" + v; }).join("||") + ")"; },
			if: function(...a) { let out = a.length % 2 ? a.pop() : "0"; while(a.length > 1) { const v = a.pop(), c = a.pop(); out = "(" + c + "?" + v + ":" + out + ")"; } return out; },
			print: function(a, b, x) { return x; }, printb: function(a, b, x) { return x; }, catch: function(x) { return x; }, nbt: function() { return "0"; },
			wrapdeg: function(x) { return "(" + CALLS.fmod("(" + x + "+180)", "360") + "-180)"; }, wraprad: function(x) { return "(" + CALLS.fmod("(" + x + "+3.14159265)", "6.28318531") + "-3.14159265)"; },
			degdiff: function(a, b) { return CALLS.wrapdeg("(" + b + "-" + a + ")"); }, raddiff: function(a, b) { return CALLS.wraprad("(" + b + "-" + a + ")"); },
			keyframe: function(k, ...f) { k = once(k); let out = f[f.length - 1]; for(let i = f.length - 2; i >= 0; i--) out = "(" + k + "<" + (i + 1) + "?" + CALLS.lerp("math.clamp(" + k + "-" + i + ",0,1)", f[i], f[i + 1]) + ":" + out + ")"; return out; },
			keyframeloop: function(k, ...f) { k = once(CALLS.fmod(k, String(f.length))); return CALLS.keyframe(k, ...f, f[0]); }
		};
		CALLS.ifb = CALLS.if;
		CALLS.sinh = function(x) { x = once(x); return "((math.exp(" + x + ")-math.exp(-" + x + "))/2)"; };

		function read(text) {
			const tokens = String(text).match(/\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+|[A-Za-z_][\w:\[\]]*(?:\.[A-Za-z_]\w*)*|&&|\|\||[<>=!]=|[-+*\/%!<>(),]/g) || [];
			let at = 0;
			const next = function() { return tokens[at]; }, take = function(t) { if(tokens[at] !== t) throw new Error("expected " + t + " but found " + tokens[at]); at++; };
			const LEVELS = [["||"], ["&&"], ["==", "!="], ["<", "<=", ">", ">="], ["+", "-"], ["*", "/", "%"]];
			function level(n) {
				if(n === LEVELS.length) return single();
				let left = level(n + 1);
				while(LEVELS[n].includes(next())) {
					const how = tokens[at++], right = level(n + 1);
					left = how === "%" ? "math.mod(" + left + "," + right + ")" : "(" + left + how + right + ")";
				}
				return left;
			}
			function single() {
				const t = tokens[at++];
				if(t === undefined) throw new Error("ends too soon");
				if(t === "-") return "(-" + single() + ")";
				if(t === "+") return single();
				if(t === "!") return "(!" + single() + ")";
				if(t === "(") { const v = level(0); take(")"); return "(" + v + ")"; }
				if(/^[\d.]/.test(t)) return Number(t).toFixed(8).replace(/\.?0+$/, "");
				if(next() === "(") {
					at++;
					const list = [];
					while(next() !== ")") {
						if(next() === undefined) throw new Error("ends too soon");
						list.push(/^(nbt|print|printb)$/.test(t) && !list.length && t !== "nbt" ? (function() { while(next() !== "," && next() !== ")") at++; return "0"; })() : t === "nbt" ? (function() { let deep = 0; while(next() !== undefined && !(deep === 0 && next() === ")")) { if(next() === "(") deep++; if(next() === ")") deep--; at++; } return "0"; })() : level(0));
						if(next() === ",") at++;
					}
					at++;
					if(CALLS[t]) return CALLS[t].apply(null, list);
					missing.add(t + "()");
					return /^ease/.test(t) && list.length === 3 ? CALLS.lerp(list[0], list[1], list[2]) : list[0] || "0";
				}
				if(/^(var|varb|global_var|global_varb)\./.test(t)) return "v.p_" + clean(t.slice(t.indexOf(".") + 1));
				const dot = t.lastIndexOf(".");
				if(dot > 0) return t.startsWith("render.") ? "0" : partValue(t.slice(0, dot), t.slice(dot + 1)) || "0";
				if(VALUES[t] !== undefined) return VALUES[t];
				missing.add(t);
				return "0";
			}
			const out = level(0);
			if(at < tokens.length) throw new Error("did not expect " + tokens[at]);
			return out;
		}
		return function(text) { // [steps to do first, the answer]
			steps = [];
			const answer = read(text);
			return [steps.join(""), answer];
		};
	}

	// ---- One mob ----
	const round = function(n) { return Math.round(n * 100000) / 100000; };
	async function readPart(zip, folder, part) { // a part can say "the rest of me is in this other file"
		if(part.model) {
			const more = await zip.json(locate(folder, part.model, ".jpm"));
			if(more) part = Object.assign({}, more, part, { animations: part.animations && part.animations.length ? part.animations : more.animations });
		}
		const list = (part.submodels || []).concat(part.submodel ? [part.submodel] : []);
		part.submodels = await Promise.all(list.map(function(p) { return readPart(zip, folder, p); }));
		return part;
	}
	function locate(folder, name, ending) {
		if(!name.endsWith(ending)) name += ending;
		if(name.includes(":")) return "assets/" + name.replace(":", "/");
		if(name.startsWith("./")) return folder + name.slice(2);
		if(name.startsWith("~/")) return "assets/minecraft/optifine/" + name.slice(2);
		return name.includes("/") ? "assets/minecraft/" + name : folder + name;
	}

	async function convertMob(zip, mob, file, missing) {
		const jem = await zip.json(file);
		if(!jem || !Array.isArray(jem.models)) return null;
		const folder = file.slice(0, file.lastIndexOf("/") + 1);
		const [vanilla, , turned] = MOBS[mob];
		const models = await Promise.all(jem.models.filter(function(m) { return m && m.part; }).map(function(m) { return readPart(zip, folder, m); }));

		// Pictures. A model can use several, but this game takes one, so they are put side by side.
		const sheets = [];
		async function sheet(name, size) {
			let data = null, key = "game";
			if(name) {
				const path = locate(folder, name, ".png");
				data = await zip.read(path);
				key = path;
				if(!data) {
					const own = path.match(/^assets\/minecraft\/textures\/entity\/(.+)\.png$/);
					data = own && pictures.get(own[1]) || null;
				}
			}
			if(!data) {
				key = "game";
				data = await zip.read("assets/minecraft/textures/entity/" + vanilla + ".png") || pictures.get(vanilla) || null;
			}
			if(!data) return null;
			let s = sheets.find(function(o) { return o.key === key && o.w === size[0] && o.h === size[1]; });
			if(!s) {
				s = { key: key, data: data, w: size[0], h: size[1], x: sheets.reduce(function(sum, o) { return sum + o.w; }, 0) };
				sheets.push(s);
			}
			return s;
		}
		const size = Array.isArray(jem.textureSize) ? jem.textureSize : [64, 32];

		// The tree of parts. Every top part is two: Minecraft's own part, and the pack's part inside it.
		const nodes = [];
		const add = function(node) {
			node.name = "b" + nodes.length;
			nodes.push(node);
			return node;
		};
		const root = add({ ids: [], parent: null, at: [0, 0, 0], abs: [0, 0, 0], turn: [0, 0, 0], boxes: [], scale: 1 });
		const flip = function(v, axes) { return [0, 1, 2].map(function(i) { return (axes.includes("xyz"[i]) ? -1 : 1) * (Number(v && v[i]) || 0); }); };
		let boxCount = 0;
		async function grow(part, parent, wearing, partSize) {
			const axes = part.invertAxis || "";
			const mySize = Array.isArray(part.textureSize) && part.textureSize.length === 2 ? part.textureSize : partSize;
			const mine = part.texture || wearing;
			const at = flip(part.translate, axes);
			const node = add({ ids: part.id ? [part.id] : [], parent: parent, at: at, abs: [0, 1, 2].map(function(i) { return parent.abs[i] + at[i]; }), turn: flip(part.rotate, axes), boxes: [], scale: Number(part.scale) || 1 });
			for(const box of part.boxes || []) {
				const c = (box.coordinates || []).map(Number);
				if(c.length !== 6 || c.some(isNaN)) continue;
				const s = await sheet(mine, mySize);
				if(!s) continue;
				const lo = [0, 1, 2].map(function(i) { return axes.includes("xyz"[i]) ? -c[i] - c[i + 3] : c[i]; });
				const grown = Array.isArray(box.sizesAdd) ? box.sizesAdd.map(Number) : ["X", "Y", "Z"].map(function(a) { return Number(box["sizeAdd" + a]) || Number(box.sizeAdd) || 0; });
				// Java counts down from the head, this counts up from the ground
				const cube = { origin: [node.abs[0] + lo[0], -(node.abs[1] + lo[1] + c[4]) + 24, node.abs[2] + lo[2]].map(round), size: [c[3], c[4], c[5]] };
				const same = grown[0] === grown[1] && grown[1] === grown[2];
				if(Array.isArray(box.textureOffset) && box.textureOffset.length === 2) {
					cube.uv = [box.textureOffset[0] + s.x, box.textureOffset[1]];
					if((part.mirrorTexture || "").includes("u")) cube.mirror = true;
					if(grown[0] || grown[1] || grown[2]) cube.inflate = same ? grown[0] : Math.max.apply(null, grown);
				}else {
					cube.uv = {};
					for(const [side, other] of [["North", "Front"], ["South", "Back"], ["East", "Right"], ["West", "Left"], ["Up", ""], ["Down", ""]]) {
						const uv = box["uv" + side] || other && box["uv" + other];
						if(Array.isArray(uv) && uv.length === 4) cube.uv[side.toLowerCase()] = { uv: [uv[0] + s.x, uv[1]], uv_size: [round(uv[2] - uv[0]), round(uv[3] - uv[1])] };
					}
					if(!Object.keys(cube.uv).length) continue;
					if(grown[0] || grown[1] || grown[2]) for(let i = 0; i < 3; i++) { cube.origin[i] = round(cube.origin[i] - grown[i]); cube.size[i] = round(cube.size[i] + grown[i] * 2); }
				}
				node.boxes.push(cube);
				boxCount++;
			}
			for(const sub of part.submodels) await grow(sub, node, mine, mySize);
			return node;
		}
		const tops = {};
		const order = models.slice().sort(function(a, b) { return (HANGS_ON[a.part] ? 1 : 0) - (HANGS_ON[b.part] ? 1 : 0) || (HANGS_ON[HANGS_ON[a.part]] ? 1 : 0) - (HANGS_ON[HANGS_ON[b.part]] ? 1 : 0); });
		const attached = new Map();
		for(const m of order) {
			if(!tops[m.part]) {
				const t = flip(m.translate, m.invertAxis || ""), where = [-t[0], 24 - t[1], -t[2]]; // where Minecraft's own part turns
				const parent = tops[HANGS_ON[m.part]] || root;
				let rest = turned && turned[m.part] || [0, 0, 0];
				if(/spider/.test(mob) && /^leg\d$/.test(m.part)) { // spider legs point outwards
					const side = where[0] < 0 ? 1 : -1, row = Math.max(0, Math.min(3, Math.round(2 - where[2])));
					rest = [0, side * [45, 22.5, -22.5, -45][row], -side * [45, 33.3, 33.3, 45][row]];
				}
				tops[m.part] = add({ ids: [m.part], top: m.part, parent: parent, at: where.map(function(v, i) { return v - parent.abs[i]; }), abs: where, turn: rest, boxes: [], scale: 1 });
			}
			attached.set(m, await grow(m, tops[m.part], m.texture || jem.texture || "", size));
		}
		if(!boxCount || !sheets.length) return null;

		// What moves
		const used = new Map(); // node -> Set of rx, ty, visible...
		const kids = function(node) { return nodes.filter(function(n) { return n.parent === node; }); };
		const under = function(node, id) { // the first one below with this name
			for(const k of kids(node)) if(k.ids.includes(id)) return k;
			for(const k of kids(node)) { const found = under(k, id); if(found) return found; }
			return null;
		};
		const makeFinder = function(self, own) {
			return function(name) {
				if(name === "this") return self;
				if(name === "part") return own;
				const path = name.split(":");
				let node = path[0] === "this" ? self : path[0] === "part" ? own : tops[path[0]] || nodes.find(function(n) { return n.ids.includes(path[0]); });
				for(const id of path.slice(1)) node = node && under(node, id);
				return node || null;
			};
		};
		const KEYS = ["tx", "ty", "tz", "rx", "ry", "rz", "sx", "sy", "sz", "visible", "visible_boxes"];
		const holder = function(node, key) {
			if(!KEYS.includes(key)) return null;
			if(!used.has(node)) used.set(node, new Set());
			used.get(node).add(key);
			return "v." + node.name + "_" + key;
		};
		let find = null, lines = [];
		const math = makeMath(function(name, key) { const node = find(name); return node ? holder(node, key) : null; }, missing);
		for(const m of models) {
			find = makeFinder(attached.get(m), tops[m.part]);
			for(const group of m.animations || []) for(const key in group) {
				let to;
				if(/^(var|varb|global_var|global_varb)\./.test(key)) to = "v.p_" + clean(key.slice(key.indexOf(".") + 1));
				else {
					const dot = key.lastIndexOf("."), node = dot > 0 && !key.startsWith("render.") && find(key.slice(0, dot).trim());
					to = node && holder(node, key.slice(dot + 1).trim());
				}
				if(!to) continue;
				try {
					const [first, answer] = math(group[key]);
					lines.push(first + to + "=" + answer + ";");
				}catch(e) {
					missing.add(key + ": " + e.message);
				}
			}
		}

		// Where everything starts each frame: Minecraft's own simple walk, so packs that build on it work
		const start = [];
		const walk = function(node) {
			const name = node.top || "", x = node.abs[0], z = node.abs[2];
			if(name === "head") return ["q.head_x_rotation/" + RAD, "q.head_y_rotation/" + RAD];
			if(/^(leg\d|(front|back|middle|left|right)_.*leg|(left|right)_leg)$/.test(name) && !/spider/.test(mob)) return [(z !== 0 && /\d|front|back|middle/.test(name) ? x * z < 0 : x < 0 ? true : false) ? "math.cos(q.limb_swing*38.17)*1.4*q.limb_swing_amount" : "math.cos(q.limb_swing*38.17+180)*1.4*q.limb_swing_amount"];
			if(/^(zombie|husk|drowned)$/.test(mob) && /_arm$/.test(name)) return ["(-1.5708)"];
			if(/_arm$/.test(name)) return ["math.cos(q.limb_swing*38.17" + (x < 0 ? "+180" : "") + ")*q.limb_swing_amount"];
			return [];
		};
		for(const node of nodes) {
			if(!node.top) continue;
			walk(node).forEach(function(code, i) { if(code) { holder(node, ["rx", "ry"][i]); node.own = node.own || {}; node.own[["rx", "ry"][i]] = code; } });
		}
		for(const [node, keys] of used) for(const key of KEYS) {
			if(!keys.has(key)) continue;
			const i = "xyz".indexOf(key[1]);
			const rest = key[0] === "t" ? node.at[i] : key[0] === "r" ? node.turn[i] * Math.PI / 180 : key[0] === "s" ? node.scale : 1;
			start.push("v." + node.name + "_" + key + "=" + (node.own && node.own[key] || round(rest)) + ";");
		}
		const program = "v.our_id=v.our_id==0?math.floor(math.random(1,30000)):v.our_id;v.our_frame=v.our_frame>=27719?0:v.our_frame+1;v.our_step=math.min(q.delta_time,0.25);v.our_time=math.mod(q.life_time*20+v.our_id,27720);" +
			start.join("") + lines.join("") + "return 0;";

		// Bones and their movements
		const moves = { b0: { rotation: [program, 0, 0], scale: "(q.is_baby?0.5:1)*" + (SIZE[mob] || 1) } };
		const bones = [];
		for(const node of nodes) {
			const keys = used.get(node) || new Set(), move = {}, v = "v." + node.name + "_";
			const bone = { name: node.name, pivot: [node.abs[0], 24 - node.abs[1], node.abs[2]].map(round) };
			if(node === root) bone.pivot = [0, 0, 0];
			if(node.parent) bone.parent = node.parent.name;
			if(["rx", "ry", "rz"].some(function(k) { return keys.has(k); })) move.rotation = ["rx", "ry", "rz"].map(function(k, i) { return keys.has(k) ? v + k + "*" + RAD : round(node.turn[i]); });
			else if(node.turn.some(Boolean)) bone.rotation = node.turn.map(round);
			if(["tx", "ty", "tz"].some(function(k) { return keys.has(k); })) move.position = ["tx", "ty", "tz"].map(function(k, i) { return !keys.has(k) ? 0 : i === 1 ? round(node.at[i]) + "-" + v + k : v + k + "-(" + round(node.at[i]) + ")"; });
			const shown = keys.has("visible") ? "(" + v + "visible?1:0)" : "";
			if(shown || node.scale !== 1 || ["sx", "sy", "sz"].some(function(k) { return keys.has(k); })) move.scale = ["sx", "sy", "sz"].map(function(k) { return (keys.has(k) ? v + k : String(node.scale)) + (shown ? "*" + shown : ""); });
			bones.push(bone);
			if(node.boxes.length) {
				if(keys.has("visible_boxes")) {
					bones.push({ name: node.name + "x", parent: node.name, pivot: bone.pivot, cubes: node.boxes });
					moves[node.name + "x"] = { scale: "(" + v + "visible_boxes?1:0)" };
				}else bone.cubes = node.boxes;
			}
			if(Object.keys(move).length) moves[node.name] = move;
		}

		// One picture for all of it
		const width = sheets.reduce(function(sum, s) { return sum + s.w; }, 0), height = Math.max.apply(null, sheets.map(function(s) { return s.h; }));
		async function draw(list) { // [{ data, x, w, h }]
			const images = await Promise.all(list.map(function(s) { return createImageBitmap(new Blob([s.data], { type: "image/png" })); }));
			const sharp = Math.max(1, Math.min(16, Math.max.apply(null, images.map(function(im, i) { return Math.round(im.width / list[i].w); }))));
			const canvas = document.createElement("canvas");
			canvas.width = width * sharp;
			canvas.height = height * sharp;
			const pen = canvas.getContext("2d");
			pen.imageSmoothingEnabled = false;
			images.forEach(function(im, i) { pen.drawImage(im, list[i].x * sharp, 0, list[i].w * sharp, list[i].h * sharp); });
			const blob = await new Promise(function(done) { canvas.toBlob(done, "image/png"); });
			return new Uint8Array(await blob.arrayBuffer());
		}
		const picture = sheets.length === 1 ? sheets[0].data : await draw(sheets);
		let eyes = null;
		if(EYES[mob]) {
			const data = await zip.read("assets/minecraft/textures/entity/" + EYES[mob] + ".png") || pictures.get(EYES[mob]);
			const own = sheets.find(function(s) { return s.key === "game" || s.key.endsWith(vanilla + ".png"); });
			if(data && own) eyes = sheets.length === 1 ? data : await draw([{ data: data, x: own.x, w: own.w, h: own.h }]);
		}
		return {
			picture: picture, eyes: eyes,
			geo: { format_version: "1.12.0", "minecraft:geometry": [{ description: { identifier: "geometry." + mob, texture_width: width, texture_height: height }, bones: bones }] },
			animation: { format_version: "1.8.0", animations: { idle: { loop: true, animation_length: 1, bones: moves } } }
		};
	}

	// ---- The whole pack ----
	const CEM = /^assets\/minecraft\/(?:optifine|emf)\/cem\/(?:[^/]+\/)?([a-z0-9_]+)\.jem$/;
	async function convert(zip, title) {
		const files = {};
		for(const n of zip.names) {
			const m = n.match(CEM);
			if(m && !files[m[1]]) files[m[1]] = n;
		}
		const missing = new Set(), done = [], failed = [], text = new TextEncoder(), out = new Map();
		for(const mob in MOBS) {
			const name = (MOBS[mob][1] || mob).split(" ").find(function(n) { return files[n]; });
			if(!name) continue;
			let made = null;
			try { made = await convertMob(zip, mob, files[name], missing); }catch(e) { console.warn("Mob packs:", mob, e); }
			if(!made) { failed.push(mob); continue; }
			const base = "assets/minecraft/";
			out.set(base + "geo/entity/" + mob + ".geo.json", text.encode(JSON.stringify(made.geo)));
			out.set(base + "animations/entity/" + mob + ".animation.json", text.encode(JSON.stringify(made.animation)));
			out.set(base + "textures/entity/" + mob + ".png", made.picture);
			if(made.eyes) out.set(base + "textures/entity/" + mob + "_glowmask.png", made.eyes);
			done.push(mob);
			await new Promise(function(r) { setTimeout(r); }); // let the page breathe
		}
		if(missing.size) console.log("Mob packs: not known: " + [...missing].join(", "));
		const others = Object.keys(files).filter(function(n) { return !Object.keys(MOBS).some(function(m) { return (MOBS[m][1] || m).split(" ").includes(n); }); });
		for(const n of zip.names) if(/^assets\/minecraft\/textures\/.+\.png(\.mcmeta)?$/.test(n) && out.size < 3500) out.set(n, out.get(n) || await zip.read(n));
		const icon = await zip.read("pack.png");
		if(icon) out.set("icon.png", icon);
		out.set("main.lua", text.encode("-- Made from a resource pack by the website. The models are in assets/minecraft/geo.\nfor mob, problem in pairs(geo.errors()) do print(\"Problem with \" .. mob .. \": \" .. problem:sub(1, 80) .. \" ... \" .. problem:sub(-160)) end\n"));
		const id = "mobs_" + (clean(title).replace(/^_+|_+$/g, "").slice(0, 40) || "pack");
		out.set("metadata.json", text.encode(JSON.stringify({ id: id, name: title.slice(0, 60), version: "1.0.0", description: "Animated mobs, made from a resource pack for OptiFine.", main: "main.lua", api: 1 })));
		return { done: done, failed: failed, others: others, missing: [...missing], files: out, id: id };
	}

	window.ourMobPacks = { isPack: function(zip) { return zip.names.some(function(n) { return CEM.test(n); }); }, convert: convert, pictures: pictures, keepPictures: keepPictures, makeMath: makeMath };
})();
