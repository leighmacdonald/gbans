/**
 * Friendly display names for the weapon codes the demo parser and the stats
 * views use internally (`spy_cicle`). Only codes whose display name is not just
 * the title-cased code are listed; everything else falls back to title case, so
 * a newly parsed weapon still renders sensibly before it is added here.
 */
export const friendlyWeaponNames: Record<string, string> = {
	// Multi-class and kill types.
	bleed_kill: "Bleed",
	telefrag: "Telefrag",
	unarmed_combat: "Unarmed Combat",
	ball: "Sandman Baseball",

	// Scout.
	force_a_nature: "Force-A-Nature",
	pep_brawlerblaster: "Baby Face's Blaster",
	the_winger: "Winger",
	pistol_scout: "Pistol",
	pep_pistol: "Pretty Boy's Pocket Pistol",
	jar_milk: "Mad Milk",
	holymackerel: "Holy Mackerel",
	scout_sword: "Three-Rune Blade",
	nessieclub: "Nessie's Nine Iron",
	mailbox: "Postal Pummeler",
	batsaber: "Batsaber",

	// Soldier.
	tf_projectile_rocket: "Rocket Launcher",
	rocketlauncher_directhit: "Direct Hit",
	blackbox: "Black Box",
	cow_mangler: "Cow Mangler 5000",
	dumpster_device: "Beggar's Bazooka",
	quake_rl: "The Original",
	tf_projectile_energy_ball: "Energy Ball",
	shotgun_soldier: "Shotgun",
	shotgun_primary: "Shotgun",
	unique_pickaxe: "Equalizer",
	unique_pickaxe_escape: "Escape Plan",
	the_maul: "Maul",

	// Pyro.
	dragons_fury: "Dragon's Fury",
	dragons_fury_bonus: "Dragon's Fury",
	shotgun_pyro: "Shotgun",
	flaregun: "Flare Gun",
	scorch_shot: "Scorch Shot",
	fireaxe: "Fire Axe",
	back_scratcher: "Back Scratcher",
	lava_axe: "Sharpened Volcano Fragment",
	sledgehammer: "Homewrecker",
	thirddegree: "Third Degree",
	annihilator: "Neon Annihilator",
	lava_bat: "Sun-on-a-Stick",
	apocofists: "Apoco-Fists",
	necro_smasher: "Necro Smasher",
	fryingpan: "Frying Pan",
	golden_fryingpan: "Golden Frying Pan",

	// Demoman.
	tf_projectile_pipe: "Grenade Launcher",
	tf_projectile_pipe_remote: "Stickybomb Launcher",
	loch_n_load: "Loch-n-Load",
	quickiebomb_launcher: "Quickiebomb Launcher",
	sticky_resistance: "Scottish Resistance",
	scotland_shard: "Scottish Handshake",
	sword: "Eyelander",
	demoshield: "Chargin' Targe",
	tide_turner: "Tide Turner",
	splendid_screen: "Splendid Screen",
	persian_persuader: "Persian Persuader",
	claidheamohmor: "Claidheamh Mòr",
	battleaxe: "Scotsman's Skullcutter",
	headtaker: "Horseless Headless Horsemann's Headtaker",
	skullbat: "Bat Outta Hell",
	demokatana: "Half-Zatoichi",

	// Heavy.
	shotgun_hwg: "Shotgun",
	brass_beast: "Brass Beast",
	gloves: "Killing Gloves of Boxing",
	gloves_running_urgently: "Gloves of Running Urgently",
	steel_fists: "Fists of Steel",
	warrior_spirit: "Warrior's Spirit",
	eviction_notice: "Eviction Notice",

	// Engineer.
	wrench_golden: "Golden Wrench",
	wrench_jag: "Jag",
	obj_sentrygun: "Sentry Gun",
	obj_sentrygun2: "Sentry Gun (Level 2)",
	obj_sentrygun3: "Sentry Gun (Level 3)",
	obj_minisentry: "Mini-Sentry",
	obj_attachment_sapper: "Sapper",
	pda_engineer_build: "Build PDA",
	pda_engineer_destroy: "Destroy PDA",
	pomson: "Pomson 6000",
	short_circuit: "Short Circuit",
	robot_arm: "Gunslinger",
	tf_projectile_mechanicalarmorb: "Rescue Ranger",

	// Medic.
	medigun: "Medi Gun",
	syringegun_medic: "Syringe Gun",
	crusaders_crossbow: "Crusader's Crossbow",
	ubersaw: "Übersaw",
	battleneedle: "Vita-Saw",
	proto_syringe: "Overdose",

	// Sniper.
	sniperrifle: "Sniper Rifle",
	tf_projectile_arrow: "Huntsman",
	awper_hand: "AWPer Hand",
	smg: "SMG",
	jar: "Jarate",
	jar_gas: "Gas Passer",
	tribalkukri: "Tribalman's Shiv",
	long_heatmaker: "Hitman's Heatmaker",
	pro_rifle: "Hitman's Heatmaker",

	// Spy.
	letranger: "L'Etranger",
	samrevolver: "Big Kill",
	spy_cicle: "The Spy-Cicle",
	kunai: "Conniver's Kunai",
	eternal_reward: "Your Eternal Reward",
	sharp_dresser: "Sharp Dresser",
};

const titleCase = (value: string) =>
	value
		.split("_")
		.filter((part) => part !== "")
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join(" ");

/**
 * Returns the display name for a weapon code, falling back to a title-cased
 * version of the code when there is no friendly name yet.
 */
export function friendlyWeaponName(code: string): string {
	return friendlyWeaponNames[code] ?? titleCase(code);
}
