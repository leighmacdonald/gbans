import { useTheme } from "@mui/material/styles";
import { TileLayer } from "react-leaflet";
import { type TileMode, tileServer } from "../util/tiles.ts";

/**
 * Basemap for every leaflet map, using the light or dark Esri canvas to match
 * the app theme.
 */
export const MapTileLayer = () => {
	const theme = useTheme();
	const mode: TileMode = theme.palette.mode === "dark" ? "dark" : "light";
	const tiles = tileServer(mode);

	return <TileLayer key={`map-tiles-${mode}`} url={tiles.url} attribution={tiles.attribution} />;
};
