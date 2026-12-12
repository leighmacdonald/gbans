export type TileMode = "dark" | "light";

const esriAttribution =
	'Tiles &copy; <a href="https://www.esri.com/">Esri</a> &mdash; Esri, HERE, Garmin, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

// Both modes use the same Esri canvas family so they line up with each other. The
// CARTO dark basemap that used to be here now answers every request with an
// "api key required" placeholder, Esri's canvas needs no key.
const tileServers: Record<TileMode, { url: string; attribution: string }> = {
	light: {
		url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
		attribution: esriAttribution,
	},
	dark: {
		url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
		attribution: esriAttribution,
	},
};

/** Tile server for the given theme mode. */
export const tileServer = (mode: TileMode) => tileServers[mode];
