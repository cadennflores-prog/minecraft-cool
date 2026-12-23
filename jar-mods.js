"use strict";

// Lets "Import mod" take normal Minecraft mods (.jar files from Fabric, Forge, NeoForge or Quilt).
// Those are written in Java, and browsers can't run Java. What we can do is read the jar and make a
// mod for this game out of its blocks, items, pictures, names, sounds and recipes.
(function() {
	if(window.ourMods.jarMods === false) return;

	const MAX_STATES = 380; // the game has room for about 400 new block states
	const MAX_FILES = 4000, MAX_BYTES = 60 * 1024 * 1024; // the game's limits are 4096 files and 64 MB

	// ---- Reading and writing zips (a jar is a zip) ----
	// The browser can unpack too, but it makes every little file wait for the game to finish drawing.
	const LENGTHS = [], DISTANCES = []; // [smallest, extra bits] for each code
	for(let i = 0, n = 3; i < 28; i++) { const e = i < 8 ? 0 : (i >> 2) - 1; LENGTHS.push([n, e]); n += 1 << e; }
	LENGTHS.push([258, 0]);
	for(let i = 0, n = 1; i < 30; i++) { const e = i < 4 ? 0 : (i >> 1) - 1; DISTANCES.push([n, e]); n += 1 << e; }
	const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
	function codes(sizes) {
		const count = new Uint16Array(16), start = new Uint16Array(16), symbols = new Uint16Array(sizes.length);
		for(const n of sizes) count[n]++;
		count[0] = 0;
		for(let i = 1; i < 16; i++) start[i] = start[i - 1] + count[i - 1];
		sizes.forEach(function(n, symbol) { if(n) symbols[start[n]++] = symbol; });
		return { count: count, symbols: symbols };
	}
	const FIXED = [codes(Array.from({ length: 288 }, function(_, i) { return i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8; })), codes(Array(30).fill(5))];
	function unpack(data, size) {
		const out = new Uint8Array(size);
		let at = 0, hold = 0, have = 0, to = 0;
		function bits(n) {
			while(have < n) {
				if(at >= data.length) throw new Error("file ends too soon");
				hold |= data[at++] << have;
				have += 8;
			}
			const v = hold & ((1 << n) - 1);
			hold >>>= n;
			have -= n;
			return v;
		}
		function symbol(table) {
			let code = 0, first = 0, index = 0;
			for(let n = 1; n < 16; n++) {
				code |= bits(1);
				const c = table.count[n];
				if(code - c < first) return table.symbols[index + code - first];
				index += c;
				first = (first + c) << 1;
				code <<= 1;
			}
			throw new Error("damaged file");
		}
		for(let last = 0; !last;) {
			last = bits(1);
			const kind = bits(2);
			if(kind === 0) {
				hold = have = 0;
				const n = data[at] | data[at + 1] << 8;
				out.set(data.subarray(at + 4, at + 4 + n), to);
				at += 4 + n;
				to += n;
				continue;
			}
			if(kind === 3) throw new Error("damaged file");
			let letters = FIXED[0], jumps = FIXED[1];
			if(kind === 2) {
				const a = bits(5) + 257, b = bits(5) + 1, c = bits(4) + 4, small = Array(19).fill(0), sizes = [];
				for(let i = 0; i < c; i++) small[ORDER[i]] = bits(3);
				const table = codes(small);
				while(sizes.length < a + b) {
					const s = symbol(table);
					if(s < 16) sizes.push(s);
					else {
						const v = s === 16 ? sizes[sizes.length - 1] : 0;
						for(let n = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); n > 0; n--) sizes.push(v);
					}
				}
				letters = codes(sizes.slice(0, a));
				jumps = codes(sizes.slice(a, a + b));
			}
			for(;;) {
				const s = symbol(letters);
				if(s === 256) break;
				if(s < 256) { out[to++] = s; continue; }
				const l = LENGTHS[s - 257], n = l[0] + bits(l[1]);
				const d = DISTANCES[symbol(jumps)], back = d[0] + bits(d[1]);
				for(let i = 0; i < n; i++, to++) out[to] = out[to - back];
			}
		}
		return out;
	}

	async function openZip(file) {
		const bytes = new Uint8Array(await file.arrayBuffer());
		const view = new DataView(bytes.buffer);
		let end = bytes.length - 22;
		while(end >= 0 && end > bytes.length - 66000 && view.getUint32(end, true) !== 0x06054b50) end--;
		if(end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new Error("not a zip");
		const files = new Map();
		let at = view.getUint32(end + 16, true);
		for(let n = view.getUint16(end + 10, true); n > 0 && view.getUint32(at, true) === 0x02014b50; n--) {
			const nameLength = view.getUint16(at + 28, true);
			const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
			files.set(name, { way: view.getUint16(at + 10, true), packed: view.getUint32(at + 20, true), size: view.getUint32(at + 24, true), at: view.getUint32(at + 42, true) });
			at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
		}
		async function read(name) {
			const f = files.get(name);
			if(!f) return null;
			const start = f.at + 30 + view.getUint16(f.at + 26, true) + view.getUint16(f.at + 28, true);
			const data = bytes.subarray(start, start + f.packed);
			if(f.way === 0) return data;
			if(f.size > MAX_BYTES) return null;
			return unpack(data, f.size);
		}
		async function json(name) {
			const data = await read(name);
			if(!data) return null;
			const text = new TextDecoder().decode(data).replace(/^\uFEFF/, "");
			try { return JSON.parse(text); }catch(e) { /* some mods have comments or real line breaks in there */ }
			try {
				return JSON.parse(text.replace(/"(?:[^"\\]|\\[\s\S])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, function(part) {
					return part[0] === '"' ? part.replace(/\r?\n/g, "\\n").replace(/\t/g, "\\t") : "";
				}).replace(/,(\s*[}\]])/g, "$1"));
			}catch(e) { return null; }
		}
		return { names: [...files.keys()], has: function(n) { return files.has(n); }, read: read, json: json };
	}

	const crcTable = new Uint32Array(256).map(function(_, n) {
		for(let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
		return n;
	});
	function crc(data) {
		let c = ~0;
		for(let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 255] ^ (c >>> 8);
		return ~c >>> 0;
	}
	function makeZip(files) { // Map of name -> Uint8Array
		const parts = [], list = [];
		let at = 0;
		for(const [name, data] of files) {
			const title = new TextEncoder().encode(name), sum = crc(data);
			const head = new DataView(new ArrayBuffer(30)), entry = new DataView(new ArrayBuffer(46));
			head.setUint32(0, 0x04034b50, true);
			entry.setUint32(0, 0x02014b50, true);
			entry.setUint16(4, 20, true);
			for(const [v, o] of [[head, 4], [entry, 6]]) {
				v.setUint16(o, 20, true);
				v.setUint16(o + 2, 0x800, true); // names are UTF-8
				v.setUint16(o + 8, 33, true); // 1 January 1980
				v.setUint32(o + 10, sum, true);
				v.setUint32(o + 14, data.length, true);
				v.setUint32(o + 18, data.length, true);
				v.setUint16(o + 22, title.length, true);
			}
			entry.setUint32(42, at, true);
			parts.push(head.buffer, title, data);
			list.push(entry.buffer, title);
			at += 30 + title.length + data.length;
		}
		const size = list.reduce(function(sum, p) { return sum + p.byteLength; }, 0);
		const end = new DataView(new ArrayBuffer(22));
		end.setUint32(0, 0x06054b50, true);
		end.setUint16(8, files.size, true);
		end.setUint16(10, files.size, true);
		end.setUint32(12, size, true);
		end.setUint32(16, at, true);
		return new Blob([...parts, ...list, end.buffer], { type: "application/zip" });
	}

	// ---- What kind of mod is it? ----
	const words = function(id) { return id.split(/[_/]/).filter(Boolean).map(function(w) { return w[0].toUpperCase() + w.slice(1); }).join(" "); };
	// Things Minecraft has renamed since older mods were made
	const RENAMED = { "minecraft:chain": "minecraft:iron_chain", "minecraft:grass": "minecraft:short_grass", "minecraft:scute": "minecraft:turtle_scute" };
	const full = function(id, home) { return String(id).includes(":") ? String(id) : (home || "minecraft") + ":" + id; };
	const now = function(id) { return RENAMED[full(id)] || full(id); };
	const cut = function(id) { const i = id.indexOf(":"); return [id.slice(0, i), id.slice(i + 1)]; };

	async function about(zip) {
		const text = function(v) { return typeof v === "string" && !v.includes("${") ? v.trim() : ""; };
		const fabric = await zip.json("fabric.mod.json");
		if(fabric) {
			let icon = fabric.icon;
			if(icon && typeof icon === "object") icon = Object.values(icon).pop();
			return { id: text(fabric.id), name: text(fabric.name), version: text(fabric.version), description: text(fabric.description), icon: icon,
				authors: (fabric.authors || []).map(function(a) { return text(a && a.name || a); }).filter(Boolean) };
		}
		const quilt = await zip.json("quilt.mod.json");
		if(quilt && quilt.quilt_loader) {
			const q = quilt.quilt_loader, m = q.metadata || {};
			return { id: text(q.id), name: text(m.name), version: text(q.version), description: text(m.description), icon: typeof m.icon === "string" ? m.icon : "", authors: Object.keys(m.contributors || {}) };
		}
		for(const name of ["META-INF/neoforge.mods.toml", "META-INF/mods.toml"]) {
			const data = await zip.read(name);
			if(!data) continue;
			const toml = new TextDecoder().decode(data).replace(/^\s*#.*$/gm, "");
			const get = function(key) {
				const m = toml.match(new RegExp("^[ \\t]*" + key + "\\s*=\\s*(?:'''([\\s\\S]*?)'''|\"\"\"([\\s\\S]*?)\"\"\"|\"((?:[^\"\\\\]|\\\\.)*)\"|'([^']*)')", "m"));
				return m ? text(m[1] || m[2] || m[3] || m[4] || "") : "";
			};
			return { id: get("modId"), name: get("displayName"), version: get("version"), description: get("description"), icon: get("logoFile"), authors: get("authors") ? [get("authors")] : [] };
		}
		const old = await zip.json("mcmod.info");
		const o = old && (Array.isArray(old) ? old[0] : old.modList && old.modList[0]);
		if(o) return { id: text(o.modid), name: text(o.name), version: text(o.version), description: text(o.description), icon: text(o.logoFile), authors: o.authorList || [] };
		return null;
	}

	// ---- Making a mod for this game ----
	// Things other mods and loaders call by group name. Without them many recipes would have no ingredients.
	const COMMON = (function() {
		const t = {}, add = function(names, items) { for(const n of names.split(" ")) t[n] = items.split(" ").map(function(i) { return i[0] === "#" ? i : "minecraft:" + i; }); };
		for(const m of ["iron", "gold", "copper"]) { add("ingots/" + m + " " + m + "_ingots", m + "_ingot"); add("raw_materials/" + m + " raw_" + m + "_ores", "raw_" + m); add("storage_blocks/" + m + " " + m + "_blocks", m + "_block"); add("ores/" + m + " " + m + "_ores", m + "_ore deepslate_" + m + "_ore"); add("nuggets/" + m + " " + m + "_nuggets", m + "_nugget"); }
		for(const g of ["diamond", "emerald", "quartz", "lapis"]) { const i = g === "lapis" ? "lapis_lazuli" : g; add("gems/" + g + " " + g + "s", i); add("storage_blocks/" + g + " " + g + "_blocks", g + "_block"); }
		add("ingots/netherite netherite_ingots", "netherite_ingot"); add("gems/amethyst", "amethyst_shard"); add("ingots/brick bricks/normal", "brick"); add("ingots/nether_brick", "nether_brick");
		add("storage_blocks/coal", "coal_block"); add("storage_blocks/redstone", "redstone_block"); add("dusts/redstone redstone_dusts", "redstone"); add("dusts/glowstone glowstone_dusts", "glowstone_dust");
		add("rods/wooden wooden_rods wood_sticks", "stick"); add("rods/blaze blaze_rods", "blaze_rod"); add("strings string", "string"); add("leathers leather", "leather"); add("feathers", "feather"); add("gunpowders gunpowder", "gunpowder"); add("bones", "bone"); add("ender_pearls", "ender_pearl"); add("slime_balls slimeballs slime_balls/slime", "slime_ball"); add("obsidians obsidian obsidians/normal", "obsidian"); add("nether_stars", "nether_star");
		add("chests chests/wooden wooden_chests", "chest"); add("barrels barrels/wooden", "barrel"); add("bookshelves", "bookshelf"); add("player_workstations/crafting_tables", "crafting_table"); add("player_workstations/furnaces", "furnace");
		add("cobblestones cobblestone cobblestones/normal", "cobblestone"); add("cobblestones/deepslate", "cobbled_deepslate"); add("stones stone", "stone"); add("gravels gravel", "gravel"); add("sands sand sands/colorless", "sand"); add("sands/red", "red_sand"); add("netherracks netherrack", "netherrack"); add("end_stones", "end_stone"); add("sandstone/blocks sandstone", "sandstone"); add("glass_blocks glass glass_blocks/colorless glass/colorless", "glass"); add("glass_panes glass_panes/colorless", "glass_pane");
		add("eggs egg", "egg"); add("seeds", "wheat_seeds beetroot_seeds melon_seeds pumpkin_seeds"); add("seeds/wheat", "wheat_seeds"); add("seeds/beetroot", "beetroot_seeds"); add("seeds/pumpkin", "pumpkin_seeds"); add("seeds/melon", "melon_seeds");
		add("crops/wheat grain/wheat grains/wheat", "wheat"); add("crops/carrot foods/carrot vegetables/carrot", "carrot"); add("crops/potato foods/potato vegetables/potato", "potato"); add("crops/beetroot vegetables/beetroot", "beetroot"); add("crops/nether_wart", "nether_wart"); add("crops/sugar_cane sugar_cane", "sugar_cane"); add("crops/pumpkin", "pumpkin"); add("crops/melon", "melon"); add("crops/cactus", "cactus"); add("crops/cocoa_bean", "cocoa_beans"); add("mushrooms", "brown_mushroom red_mushroom");
		add("foods/vegetable vegetables", "carrot potato beetroot"); add("foods/fruit fruits", "apple melon_slice sweet_berries"); add("foods/berry berries", "sweet_berries glow_berries"); add("foods/bread bread bread/wheat", "bread"); add("foods/raw_meat", "beef porkchop chicken mutton rabbit"); add("foods/cooked_meat", "cooked_beef cooked_porkchop cooked_chicken cooked_mutton cooked_rabbit");
		for(const m of ["beef", "chicken", "mutton", "rabbit"]) { add("foods/raw_" + m + " raw_" + m, m); add("foods/cooked_" + m + " cooked_" + m, "cooked_" + m); }
		add("foods/raw_pork raw_pork foods/raw_bacon", "porkchop"); add("foods/cooked_pork cooked_pork", "cooked_porkchop"); add("foods/raw_fish raw_fishes", "cod salmon"); add("foods/cooked_fish cooked_fishes", "cooked_cod cooked_salmon"); add("foods/milk milk drinks/milk milks buckets/milk milk_buckets", "milk_bucket"); add("buckets/empty empty_buckets", "bucket"); add("buckets/water water_buckets", "water_bucket"); add("buckets/lava lava_buckets", "lava_bucket");
		add("tools/shear shears", "shears"); add("tools/bow", "bow");
		for(const c of ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"]) add("dyes/" + c + " " + c + "_dyes", c + "_dye");
		return t;
	})();
	const VANILLA_RECIPES = ["crafting_shaped", "crafting_shapeless", "smelting", "blasting", "smoking", "campfire_cooking", "stonecutting", "smithing_transform"];

	async function convert(file) {
		const zip = await openZip(file);
		const lua = zip.names.find(function(n) { return /^([^/]+\/)?(metadata|manifest)\.json$/.test(n); });
		const java = zip.names.some(function(n) { return n.endsWith(".class"); });
		const info = await about(zip);
		if(lua && !info) return { ready: true };
		if(!info && !java) return { unknown: true, pack: zip.has("pack.mcmeta") };

		// Which part of the jar holds the mod's own things?
		const count = {};
		for(const n of zip.names) {
			const m = n.match(/^assets\/([a-z0-9_.-]+)\/(?:blockstates|items|models\/item)\/[^/]+\.json$/);
			if(m && m[1] !== "minecraft") count[m[1]] = (count[m[1]] || 0) + 1;
		}
		const ns = Object.keys(count).sort(function(a, b) { return count[b] - count[a]; })[0] || (info && info.id) || "mod";
		const base = "assets/" + ns + "/";
		const report = { id: info && info.id || "", name: info && info.name || words(ns), java: java, blocks: 0, items: 0, recipes: 0, machine: 0, left: 0, sounds: 0, foods: 0, tools: 0 };
		const out = new Map();
		let bytes = 0;
		const text = new TextEncoder();
		function put(name, data) {
			if(out.has(name)) return true;
			if(out.size >= MAX_FILES || bytes + data.length > MAX_BYTES) return false;
			out.set(name, data);
			bytes += data.length;
			return true;
		}
		const putJson = function(name, value) { return put(name, text.encode(JSON.stringify(value))); };

		// Names
		const lang = {};
		Object.assign(lang, await zip.json(base + "lang/en_us.json"));
		for(const n of ["en_us.lang", "en_US.lang"]) {
			const data = await zip.read(base + "lang/" + n);
			if(data) for(const line of new TextDecoder().decode(data).split(/\r?\n/)) {
				const m = line.match(/^(?:tile|item)\.(?:[^=]*[.:])?([A-Za-z0-9_]+)\.name=(.*)$/);
				if(m) lang["item." + ns + "." + m[1].toLowerCase()] = m[2];
			}
		}
		const hasNames = Object.keys(lang).some(function(k) { return k.startsWith("block." + ns + ".") || k.startsWith("item." + ns + "."); });
		const nameOf = function(id, first) {
			const v = lang[first + "." + ns + "." + id] || lang["item." + ns + "." + id] || lang["block." + ns + "." + id];
			return typeof v === "string" ? v.replace(/§./g, "") : "";
		};

		// Models. Only what is used gets copied. Pictures have to be in "block" or "item" for the game to find them.
		const models = new Map(); // id -> { ok, data, chain }
		async function picture(id) { // gives back the id to use, or null when it isn't there
			const [space, path] = cut(full(id));
			if(space === "minecraft" && !zip.has("assets/minecraft/textures/" + path + ".png")) return space + ":" + path;
			const from = "assets/" + space + "/textures/" + path + ".png";
			const data = await zip.read(from);
			if(!data) return null;
			const to = /^(block|item)\//.test(path) ? path : "block/" + path.toLowerCase();
			if(!put("assets/" + space + "/textures/" + to + ".png", data)) return null;
			const moving = await zip.read(from + ".mcmeta");
			if(moving) put("assets/" + space + "/textures/" + to + ".png.mcmeta", moving);
			return space + ":" + to;
		}
		async function model(id, depth) {
			id = full(id);
			if(models.has(id)) return models.get(id);
			const [space, path] = cut(id);
			const name = "assets/" + space + "/models/" + path + ".json";
			if(!zip.has(name)) {
				const game = { ok: space === "minecraft", id: id, chain: [id], textures: {}, shaped: false };
				models.set(id, game);
				return game;
			}
			const result = { ok: false, id: id, chain: [id], textures: {}, shaped: false };
			models.set(id, result);
			const data = await zip.json(name);
			if(!data || (depth || 0) > 12) return result;
			for(const key of ["loader", "render_type", "neoforge_data", "forge_data", "format_version", "credit", "groups"]) {
				if(key === "loader" && data.loader && !data.parent && !data.elements) return result;
				delete data[key];
			}
			if(data.parent) {
				const parent = await model(data.parent, (depth || 0) + 1);
				if(!parent.ok) {
					if(!data.elements && !Object.keys(data.textures || {}).length) return result;
					if(!data.elements) { // a kind of model only its loader knows: show it as a flat picture or a plain block
						const main = data.textures.layer0 || data.textures.all || data.textures.texture || Object.values(data.textures)[0];
						data.textures = /\/?item\//.test(path) || path.startsWith("item/") ? { layer0: main } : { all: main };
						data.parent = data.textures.layer0 ? "minecraft:item/generated" : "minecraft:block/cube_all";
					}else delete data.parent;
				}else {
					data.parent = parent.id;
					result.chain = result.chain.concat(parent.chain);
					Object.assign(result.textures, parent.textures);
					result.shaped = parent.shaped;
				}
			}
			for(const key in data.textures || {}) {
				let t = data.textures[key];
				if(t && typeof t === "object") t = t.sprite || "";
				if(typeof t !== "string" || !t) { delete data.textures[key]; continue; }
				if(t[0] !== "#") {
					t = await picture(t);
					if(!t) { delete data.textures[key]; continue; }
				}
				data.textures[key] = result.textures[key] = t;
			}
			if(data.elements) result.shaped = true;
			delete data.overrides;
			result.ok = putJson(name, data);
			return result;
		}

		// Tags tell us which tool a block needs and which items are food
		const tags = { block: {}, item: {} };
		for(const n of zip.names) {
			const m = n.match(/^data\/([a-z0-9_.-]+)\/tags\/(block|item)s?\/(.+)\.json$/);
			if(!m) continue;
			const data = await zip.json(n);
			if(!data || !Array.isArray(data.values)) continue;
			const id = m[1] + ":" + m[3];
			tags[m[2]][id] = (tags[m[2]][id] || []).concat(data.values.map(function(v) { return typeof v === "string" ? v : v && v.id || ""; }).filter(Boolean));
		}
		const inTag = function(kind, tag, id, depth) {
			const list = tags[kind][tag];
			return !!list && list.some(function(v) { return v === id || v[0] === "#" && (depth || 0) < 6 && inTag(kind, v.slice(1), id, (depth || 0) + 1); });
		};
		const isFood = function(id) {
			return Object.keys(tags.item).some(function(t) { return /^(c|forge|neoforge):(foods?|drinks)(\/|$)/.test(t) && !/seed|dough|ingredient|safe_raw|edible_when_placed/.test(t) && inTag("item", t, id); });
		};
		const itemModel = async function(id) { // the model an item uses in your hand
			const def = await zip.json(base + "items/" + id + ".json");
			let found = null;
			(function look(v) {
				if(found || !v || typeof v !== "object") return;
				if(typeof v.model === "string") { found = v.model; return; }
				for(const k of ["model", "fallback", "on_false", "on_true", "cases", "entries", "models"]) if(v[k]) look(v[k]);
				if(Array.isArray(v)) v.forEach(look);
			})(def);
			if(!found && zip.has(base + "models/item/" + id + ".json")) found = ns + ":item/" + id;
			return found;
		};

		// Blocks
		const blocks = [], items = [], known = new Set();
		const good = /^[a-z0-9_]{1,64}$/;
		const BEST = { facing: ["north"], half: ["lower", "bottom"], type: ["bottom", "single"], shape: ["straight"], axis: ["y"], face: ["floor"], attachment: ["floor"], part: ["foot"], hinge: ["left"] };
		function pickVariant(state) {
			if(state.variants) {
				let best = null, most = -1;
				for(const key in state.variants) {
					let score = 0;
					for(const pair of key.split(",")) {
						const [k, v] = pair.split("=");
						if(v === undefined) continue;
						if(k === "servings") score += Number(v) / 100; // a full plate
						else if(v === "false" || v === "0" || (BEST[k] || []).includes(v)) score++;
					}
					let v = state.variants[key];
					if(Array.isArray(v)) v = v[0];
					if(v && v.model && score > most) { most = score; best = v.model; }
				}
				return best;
			}
			if(Array.isArray(state.multipart)) {
				const part = state.multipart.find(function(p) { return !p.when; }) || state.multipart[0];
				const v = part && (Array.isArray(part.apply) ? part.apply[0] : part.apply);
				return v && v.model;
			}
			return null;
		}
		let states = 0;
		for(const n of zip.names) {
			if(!n.startsWith(base + "blockstates/") || !n.endsWith(".json")) continue;
			const id = n.slice(base.length + 12, -5);
			if(!good.test(id) || hasNames && !nameOf(id, "block")) continue;
			if(!zip.has(base + "items/" + id + ".json") && !zip.has(base + "models/item/" + id + ".json")) continue; // crops and wall parts: not something you can hold
			const state = await zip.json(n);
			const picked = state && pickVariant(state);
			if(!picked) continue;
			const m = await model(picked.includes("/") ? picked : full(picked, ns).replace(":", ":block/"));
			if(!m.ok) continue;
			const cross = m.chain.some(function(c) { return /^minecraft:block\/(tinted_)?cross$/.test(c); });
			if(!m.shaped && !m.chain.some(function(c) { return c.startsWith("minecraft:") && c !== "minecraft:block/block"; })) continue; // drawn by Java code (signs, chests): you would not see it, so it becomes an item
			const plain = !m.shaped && m.chain.some(function(c) { return /^minecraft:block\/(cube|orientable)/.test(c); });
			const keys = Object.keys(state.variants || {}).join(",");
			const def = { name: nameOf(id, "block") || words(id) };
			if(cross && m.textures.cross) {
				def.shape = "cross";
				def.texture = m.textures.cross.startsWith("minecraft:") ? m.textures.cross : "assets/" + m.textures.cross.replace(":", "/textures/") + ".png";
			}else {
				def.model = "assets/" + m.id.replace(":", "/models/") + ".json";
				if(m.id.startsWith("minecraft:") && !out.has(def.model)) { // the game's own model: give it a file of our own
					def.model = base + "models/block/our_" + id + ".json";
					putJson(def.model, { parent: m.id });
				}
				if(/facing=(north|east)/.test(keys)) def.rotate = "horizontal";
				else if(/axis=x/.test(keys)) def.rotate = "axis";
				if(!plain) def.transparent = true;
			}
			const cost = def.rotate === "horizontal" ? 4 : def.rotate === "axis" ? 3 : 1;
			const me = ns + ":" + id;
			for(const tool of ["pickaxe", "axe", "shovel", "hoe"]) if(inTag("block", "minecraft:mineable/" + tool, me)) def.tool = tool;
			for(const level of ["stone", "iron", "diamond"]) if(inTag("block", "minecraft:needs_" + level + "_tool", me)) def.toolLevel = level;
			def.sound = /glass/.test(id) ? "glass" : /wool|carpet|canvas|rug/.test(id) ? "wool" : def.tool === "axe" ? "wood" : def.tool === "shovel" ? "gravel" : def.tool === "hoe" ? "grass" : /metal|_block$/.test(id) && def.toolLevel ? "metal" : cross ? "grass" : "stone";
			def.hardness = def.shape === "cross" ? 0 : def.tool === "pickaxe" ? 2.5 : def.tool === "axe" ? 2 : def.tool ? 0.6 : 1;
			if(/lamp|lantern|torch|glow/.test(id)) def.light = 14;
			blocks.push({ id: id, def: def, cost: cost });
		}
		// Not enough room for all of them? First stop turning them, then leave some out.
		const total = blocks.reduce(function(sum, b) { return sum + b.cost; }, 0);
		if(total > MAX_STATES) for(const b of blocks) if(b.cost > 1) { delete b.def.rotate; b.cost = 1; }
		const room = [];
		for(const b of blocks) {
			if(states + b.cost > MAX_STATES) { report.left++; continue; }
			states += b.cost;
			room.push(b);
			known.add(b.id);
		}

		// Items
		const names = new Set();
		for(const n of zip.names) {
			const m = n.startsWith(base) && n.slice(base.length).match(/^(?:items|models\/item)\/([a-z0-9_]+)\.json$/);
			if(m) names.add(m[1]);
		}
		const skipped = new Set(blocks.map(function(b) { return b.id; }));
		for(const id of names) {
			if(!good.test(id) || skipped.has(id) || hasNames && !nameOf(id, "item")) continue;
			const start = await itemModel(id);
			const m = start && await model(start);
			if(!m || !m.ok) continue;
			const def = { name: nameOf(id, "item") || words(id) };
			const flat = m.textures.layer0;
			if(flat && !m.shaped && !m.textures.layer1) def.texture = flat.startsWith("minecraft:") ? flat : "assets/" + flat.replace(":", "/textures/") + ".png";
			else {
				def.model = "assets/" + m.id.replace(":", "/models/") + ".json";
				if(!out.has(def.model)) {
					def.model = base + "models/item/our_" + id + ".json";
					putJson(def.model, { parent: m.id });
				}
			}
			const me = ns + ":" + id;
			const tool = id.match(/(?:^|_)(pickaxe|axe|shovel|hoe|sword|knife|dagger)$/);
			if(tool) {
				const material = (id.match(/wood|stone|flint|copper|iron|gold|diamond|netherite/) || ["iron"])[0].replace("flint", "stone");
				def.tool = { type: tool[1].replace(/knife|dagger/, "sword"), material: material };
				report.tools++;
			}else if(isFood(me)) {
				def.food = { nutrition: /pie_slice|slice|raw_|cookie|leaf|cabbage$|tomato$|onion$/.test(id) ? 2 : /stew|soup|plate|pasta|steak|roast|dinner|sandwich|burger|curry|rice/.test(id) ? 9 : 5, saturation: 0.6 };
				if(/juice|cider|cocoa|tea$|drink|milk|coffee/.test(id)) def.food.drink = true;
				report.foods++;
			}
			items.push({ id: id, def: def });
			known.add(id);
		}
		report.blocks = room.length;
		report.items = items.length;

		// Recipes
		const recipes = [], needed = new Set();
		const exists = function(id) { const [space, path] = cut(full(id)); return space === "minecraft" || space === ns && known.has(path); };
		const tagWorks = function(id, depth) { // is there at least one thing in this group?
			if(id.startsWith("minecraft:") && !tags.item[id]) return true;
			const common = /^(c|forge|neoforge):/.test(id) && COMMON[cut(id)[1]];
			return !!common || (tags.item[id] || []).some(function(v) { return v[0] === "#" ? (depth || 0) < 6 && tagWorks(v.slice(1), (depth || 0) + 1) : exists(v); });
		};
		const useTag = function(id) {
			if(needed.has(id)) return;
			needed.add(id);
			for(const v of tags.item[id] || []) if(v[0] === "#") useTag(v.slice(1));
		};
		function ingredient(v) { // the new way to write it, or null when we don't have it
			if(typeof v === "string") {
				if(v[0] !== "#") return exists(v) ? now(v) : null;
				const id = full(v.slice(1));
				if(!tagWorks(id)) return null;
				useTag(id);
				return "#" + id;
			}
			if(Array.isArray(v)) {
				const list = v.map(ingredient).filter(Boolean);
				const group = list.find(function(i) { return i[0] === "#"; });
				return group || (list.length > 1 ? list : list[0]) || null;
			}
			if(!v || typeof v !== "object") return null;
			if(v.item || v.id) return ingredient(v.item || v.id);
			if(v.tag) return ingredient("#" + v.tag);
			if(v.ingredient) return ingredient(v.ingredient);
			return null;
		}
		function product(r) {
			let v = r.result !== undefined ? r.result : r.output !== undefined ? r.output : r.results || r.outputs;
			if(Array.isArray(v)) v = v[0];
			if(v && v.item && typeof v.item === "object") v = Object.assign({}, v.item, { count: v.count || v.item.count });
			const id = typeof v === "string" ? v : v && (v.id || v.item);
			if(typeof id !== "string" || !exists(id)) return null;
			return { id: now(id), count: Math.min(99, Math.max(1, Math.floor(v.count || r.count || 1) || 1)) };
		}
		for(const n of zip.names) {
			const m = n.match(/^data\/([a-z0-9_.-]+)\/recipes?\/(.+)\.json$/);
			if(!m) continue;
			const r = await zip.json(n);
			if(!r || typeof r.type !== "string") continue;
			const result = product(r);
			if(!result) continue;
			const type = full(r.type), kind = cut(type)[1];
			let made = null, machine = false;
			if(type.startsWith("minecraft:") && !VANILLA_RECIPES.includes(kind)) continue;
			if(type === "minecraft:crafting_shaped" && r.key && Array.isArray(r.pattern)) {
				const key = {};
				const used = new Set(r.pattern.join("").replace(/ /g, ""));
				let all = true;
				for(const letter of used) if(!(key[letter] = ingredient(r.key[letter]))) all = false;
				if(all) made = { type: type, pattern: r.pattern, key: key, result: result };
			}else if(/^minecraft:(smelting|blasting|smoking|campfire_cooking|stonecutting)$/.test(type)) {
				const input = ingredient(r.ingredient);
				if(input) {
					made = { type: type, ingredient: input, result: result };
					if(kind !== "stonecutting") { made.experience = Number(r.experience) || 0; made.cookingtime = Number(r.cookingtime) || (kind === "smelting" ? 200 : kind === "campfire_cooking" ? 600 : 100); }
				}
			}else if(type === "minecraft:smithing_transform") {
				const t = ingredient(r.template), b = ingredient(r.base), a = ingredient(r.addition);
				if(t && b && a) made = { type: type, template: t, base: b, addition: a, result: result };
			}else {
				// Shapeless, or made in one of the mod's own machines. Those don't run here, so use a crafting table.
				machine = type !== "minecraft:crafting_shapeless";
				let list = r.ingredients || r.inputs;
				if(Array.isArray(list) && list.length && (!machine || list.length > 1)) {
					list = list.flatMap(function(i) { return Array(i && typeof i === "object" && i.count > 1 ? Math.min(9, i.count) : 1).fill(i); }).map(ingredient);
					if(r.container) list.push(ingredient(r.container));
					if(list.length <= 9 && list.every(Boolean)) made = { type: "minecraft:crafting_shapeless", ingredients: list, result: result };
				}
			}
			if(!made) continue;
			if(putJson("data/" + ns + "/recipe/" + m[2].toLowerCase().replace(/[^a-z0-9_/.-]/g, "_") + (m[1] === ns ? "" : "_" + m[1]) + ".json", made)) {
				report.recipes++;
				if(machine) report.machine++;
			}
		}
		for(const id of needed) {
			const [space, path] = cut(id);
			if(space === "minecraft" && !tags.item[id]) continue;
			const values = (tags.item[id] || []).filter(function(v) { return v[0] === "#" ? tagWorks(v.slice(1)) : exists(v); });
			if(space !== "minecraft") for(const v of COMMON[path] || []) if(!values.includes(v)) values.push(v);
			putJson("data/" + space + "/tags/item/" + path + ".json", { values: values.map(function(v) { return { id: v[0] === "#" ? v : now(v), required: false }; }) });
		}

		// Sounds, and changes to Minecraft's own pictures
		const sounds = await zip.json(base + "sounds.json");
		if(sounds) for(const key in sounds) {
			const list = [];
			for(const s of sounds[key].sounds || []) {
				const [space, path] = cut(full(typeof s === "string" ? s : s.name || "", "minecraft"));
				const data = await zip.read("assets/" + space + "/sounds/" + path + ".ogg");
				if(data && put("assets/" + space + "/sounds/" + path + ".ogg", data)) list.push(s);
				else if(space === "minecraft") list.push(s);
			}
			sounds[key].sounds = list;
			report.sounds++;
		}
		if(report.sounds) putJson(base + "sounds.json", sounds);
		let changed = 0;
		for(const n of zip.names) {
			if(/^assets\/minecraft\/(textures\/.+\.png(\.mcmeta)?|lang\/.+\.json|sounds\/.+\.ogg)$/.test(n) && put(n, await zip.read(n) || new Uint8Array())) changed++;
		}
		report.changed = changed;
		report.empty = !(room.length || items.length || recipes.length || changed);
		if(report.empty) return { report: report };

		// The mod itself: a list of things to add, and a few lines that add them
		const icon = info && info.icon && await zip.read(String(info.icon).replace(/^\.?\//, ""));
		const id = (/^[a-z0-9_-][a-z0-9_.-]*$/.test(ns) ? ns : "jar_mod").slice(0, 60).replace(/[_.]+$/, "");
		if(icon) put("icon.png", icon);
		putJson("things.json", { blocks: room.map(function(b) { return { id: b.id, def: b.def }; }), items: items });
		put("main.lua", text.encode([
			"-- Made from a .jar by the website. Java code can't run in a browser, so this only",
			"-- adds the mod's blocks, items, pictures, names, sounds and recipes.",
			'local things = json.decode(mod.read("things.json"))',
			"local failed = 0",
			"for _, kind in ipairs({ \"blocks\", \"items\" }) do",
			"  local add = kind == \"blocks\" and blocks.register or items.register",
			"  for _, thing in ipairs(things[kind]) do",
			"    local ok, problem = pcall(add, thing.id, thing.def)",
			"    if not ok then",
			"      failed = failed + 1",
			"      print(\"Could not add \" .. thing.id .. \": \" .. tostring(problem))",
			"    end",
			"  end",
			"end",
			"print(\"Added \" .. (#things.blocks + #things.items - failed) .. \" blocks and items, \" .. failed .. \" didn't work\")",
			""
		].join("\n")));
		const files = new Map([["metadata.json", text.encode(JSON.stringify({
			id: id, name: report.name.slice(0, 60), version: info && info.version || "1.0.0",
			description: ("Made from a .jar: blocks, items and recipes only. " + (info && info.description || "")).slice(0, 400),
			authors: info ? info.authors.slice(0, 6) : [], main: "main.lua", api: 1
		}, null, 2))]]);
		for(const [name, data] of out) files.set(name, data);
		return { report: report, file: new File([makeZip(files)], id + ".zip", { type: "application/zip" }) };
	}
	window.ourJarMods = { convert: convert, openZip: openZip, makeZip: makeZip };

	// Animated mob packs (see mob-packs.js)
	const NAMES = { zombie: "zombies", husk: "husks", drowned: "drowned", enderman: "endermen", squid: "squid", glow_squid: "glow squid", goat: "goats", silverfish: "silverfish", witch: "witches", allay: "allays", polar_bear: "polar bears" };
	const mobName = function(id) { return NAMES[id] || id.replace(/_/g, " ") + "s"; };
	async function handlePack(file, zip) {
		const title = file.name.replace(/\.(zip|jar)$/i, "").replace(/[_+]+/g, " ").trim() || "Mob pack";
		const pack = await window.ourMobPacks.convert(zip, title);
		cover.remove();
		if(!pack.done.length) {
			await show("No mobs to bring over", ["This pack has mob models, but none that can be shown in this game."], "", "Close");
			return null;
		}
		const lines = [["yes", many(pack.done.length, "mob") + " with new models and animations: " + pack.done.map(mobName).join(", ")]];
		if(pack.others.length || pack.failed.length) lines.push(["no", "The other mobs in this pack stay normal. This game can only show one look for each kind, so villagers, cats, horses, sheep and others would lose their colors or clothes"]);
		lines.push(["no", "Things mobs wear or hold, saddles, and cold or warm pigs, cows and chickens will not show on the new models"]);
		lines.push("After you install it, refresh the page. If the game gets slow, turn the mod off on the Mods screen and refresh again.");
		return await show("Import " + title + "?", lines, "Import mobs", "Cancel") ? new File([makeZip(new Map([["metadata.json", pack.files.get("metadata.json")], ...pack.files]))], pack.id + ".zip", { type: "application/zip" }) : null;
	}

	// ---- The box that tells you what will work ----
	const cover = document.createElement("div");
	cover.id = "jarCover";
	cover.innerHTML = '<div id="jarBox" role="dialog" aria-labelledby="jarTitle"><h2 id="jarTitle"></h2><div id="jarText" role="status"></div>' +
		'<button id="jarYes" type="button"></button><button id="jarNo" type="button"></button></div>';
	const $ = function(id) { return cover.querySelector("#" + id); };
	for(const type of ["mousedown", "mouseup", "click", "touchstart", "touchend", "touchmove", "wheel", "keydown", "keyup"]) {
		cover.addEventListener(type, function(e) { e.stopPropagation(); }); // not for the game behind it
	}
	function show(title, lines, yes, no) { // true when you pick the first button
		$("jarTitle").textContent = title;
		$("jarText").replaceChildren(...lines.map(function(line) {
			const p = document.createElement("p");
			if(Array.isArray(line)) {
				p.className = line[0];
				line = line[1];
			}
			p.textContent = line;
			return p;
		}));
		for(const [id, text] of [["jarYes", yes], ["jarNo", no]]) {
			$(id).hidden = !text;
			$(id).textContent = text || "";
		}
		if(!cover.isConnected) document.body.append(cover);
		const first = $(yes ? "jarYes" : "jarNo");
		if(!first.hidden) first.focus({ preventScroll: true });
		return new Promise(function(done) {
			const close = function(answer) { cover.remove(); done(answer); };
			$("jarYes").onclick = function() { close(true); };
			$("jarNo").onclick = function() { close(false); };
			cover.onkeydown = function(e) { if(e.key === "Escape" && !$("jarNo").hidden) close(false); };
		});
	}
	const many = function(n, one, more) { return n + " " + (n === 1 ? one : more || one + "s"); };

	async function handle(file) { // gives back the file for the game, or null
		show("Reading " + file.name, ["One moment..."]);
		let result;
		try {
			const zip = await openZip(file);
			if(window.ourMobPacks && window.ourMobPacks.isPack(zip) && !zip.has("metadata.json")) return await handlePack(file, zip);
			result = await convert(file);
		}catch(e) {
			console.error("Jar mods:", e);
			cover.remove();
			if(!/\.jar$/i.test(file.name)) return file; // let the game say what's wrong
			await show("That didn't work", ["This file could not be read. It may not have downloaded all the way. Try downloading the mod again."], "", "Close");
			return null;
		}
		cover.remove();
		if(result.unknown && result.pack) {
			await show("This is a resource pack", ["It isn't a mod, so it goes somewhere else: Options, then Resource Packs, then Import Pack."], "", "Close");
			return null;
		}
		if(result.ready || result.unknown && !/\.jar$/i.test(file.name)) return new File([file], file.name.replace(/\.jar$/i, "") .replace(/\.zip$/i, "") + ".zip", { type: "application/zip" });
		if(result.unknown) {
			await show("That's not a mod", ["There is no Minecraft mod in this .jar file."], "", "Close");
			return null;
		}
		const r = result.report;
		if(/^(entity_model_features|entity_texture_features)$/.test(r.id)) {
			await show("You don't need this mod", [
				r.name + " is Java code, and browsers can't run Java. But this website can load animated mob packs without it.",
				"Pick the pack itself here instead, like the Fresh Animations .zip."
			], "", "Close");
			return null;
		}
		if(r.empty) {
			await show(r.name + " can't be used here", [
				"This mod is all Java code, and browsers can't run Java. It has no blocks, items or recipes to bring over.",
				"Mods like Sodium, JEI and minimaps are like this. For those, look for a mod made for Eaglercraft."
			], "", "Close");
			return null;
		}
		const lines = [];
		if(r.blocks || r.items) lines.push(["yes", many(r.blocks, "block") + " and " + many(r.items, "item") + (r.tools || r.foods ? " (with " + many(r.tools, "tool") + " and " + many(r.foods, "food") + ")" : "")]);
		if(r.recipes) lines.push(["yes", many(r.recipes, "recipe") + (r.machine ? ". " + r.machine + " of them need the mod's own machines, so you make those at a crafting table" : "")]);
		if(r.changed) lines.push(["yes", many(r.changed, "changed picture, name or sound", "changed pictures, names and sounds")]);
		if(r.left) lines.push(["no", many(r.left, "block") + " left out, because the game has no more room"]);
		if(r.java) lines.push(["no", "Mobs, machines, menus, new worlds and special powers. They are Java code, and browsers can't run Java"]);
		lines.push("Works in your own worlds, not on servers. If you remove the mod later, its blocks turn into air.");
		const yes = await show("Import " + r.name + "?", lines, "Import what works", "Cancel");
		return yes ? result.file : null;
	}

	// ---- Getting in between the game and the file you pick ----
	const isOurs = function(input) { return input instanceof HTMLInputElement && input.type === "file" && /\.lua/.test(input.accept) && /\.zip/.test(input.accept); };
	const click = HTMLInputElement.prototype.click;
	HTMLInputElement.prototype.click = function() {
		if(isOurs(this) && !/\.jar/.test(this.accept)) this.accept += ",.jar,application/java-archive";
		return click.call(this);
	};
	const checked = new WeakSet(); // files that are ready for the game
	const needsLook = function(file) { return file && !checked.has(file) && /\.(jar|zip)$/i.test(file.name); };
	const listFor = function(file) {
		checked.add(file);
		const list = new DataTransfer();
		list.items.add(file);
		for(const f of list.files) checked.add(f);
		return list;
	};
	window.addEventListener("change", async function(e) {
		const input = e.target;
		if(!isOurs(input) || !input.files || !needsLook(input.files[0])) return;
		e.stopImmediatePropagation();
		const file = await handle(input.files[0]);
		if(!file) {
			input.value = "";
			input.dispatchEvent(new Event("cancel", { bubbles: true }));
			return;
		}
		input.files = listFor(file).files;
		checked.add(input.files[0]);
		input.dispatchEvent(new Event("change", { bubbles: true }));
	}, true);

	let screenName = "";
	window.ourScreenHooks.push(function(screen) { screenName = screen ? screen.split(".").pop() : ""; });
	window.addEventListener("drop", async function(e) {
		const file = e.dataTransfer && e.dataTransfer.files[0];
		if(!needsLook(file) || !/\.jar$/i.test(file.name) && screenName !== "BridgeScreen") return;
		e.preventDefault();
		e.stopImmediatePropagation();
		const target = e.target, x = e.clientX, y = e.clientY;
		const ready = await handle(file);
		if(ready) target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: listFor(ready) }));
	}, true);
})();
