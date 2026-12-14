import PauseIcon from "@mui/icons-material/Pause";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import RefreshIcon from "@mui/icons-material/Refresh";
import Box from "@mui/material/Box";
import GlobalStyles from "@mui/material/GlobalStyles";
import IconButton from "@mui/material/IconButton";
import Stack from "@mui/material/Stack";
import Tooltip from "@mui/material/Tooltip";
import { useEffect, useState } from "react";

function getImageUrl(name: string | number) {
	// note that this does not include files in subdirectories
	if (import.meta.env.MODE === "development") {
		return `/public/bg/${name}.png`;
	} else {
		// Prefer WebP with PNG fallback via srcset-like approach in CSS
		return `/bg/${name}.webp`;
	}
}

const randBGNum = () => {
	const numberOfBgImages = 265;

	return Math.floor(Math.random() * numberOfBgImages);
};

const getPausedState = () => {
	const bgPaused = localStorage.getItem("bgPaused");
	if (!bgPaused) {
		return false;
	}

	return bgPaused === "true";
};

const savePausedState = (state: boolean) => {
	localStorage.setItem("bgPaused", state.toString());
};

const saveBGNum = (num: number) => {
	localStorage.setItem("bgNum", num.toString());
};

const getBGNum = () => {
	return Number(localStorage.getItem("bgNum"));
};

export const BackgroundImageProvider = () => {
	const [paused, setPaused] = useState(getPausedState());
	const [num, setNum] = useState(() => {
		if (paused) {
			return getBGNum();
		}
		return randBGNum();
	});

	const setBG = (num: number) => {
		setNum(num);
		saveBGNum(num);
	};

	const togglePaused = () => {
		setPaused((prev) => {
			savePausedState(!prev);
			return !prev;
		});
	};

	useEffect(() => {
		saveBGNum(num);
	}, [num]);

	return (
		<>
			{/* Anchored to the content wrapper's top edge so the buttons line up with the page
			    content, and stacked vertically in the right gutter where nothing covers them. */}
			<Box
				sx={{
					position: "absolute",
					top: 0,
					left: "100%",
					marginLeft: 0.25,
					zIndex: 1100,
					// The gutter beside the content only exists on wide screens.
					display: { xs: "none", md: "block" },
				}}
			>
				<Stack direction={"column"} spacing={0.5}>
					<Tooltip title={"Randomly select a background image"} placement={"left"}>
						<IconButton
							size={"small"}
							aria-label={"Randomly select a background image"}
							onClick={() => {
								setBG(randBGNum());
							}}
						>
							<RefreshIcon fontSize={"small"} />
						</IconButton>
					</Tooltip>
					<Tooltip
						title={
							paused
								? "Resume randomly selecting new backgrounds"
								: "Pause randomly selecting new backgrounds"
						}
						placement={"left"}
					>
						<IconButton
							size={"small"}
							aria-label={paused ? "Resume random backgrounds" : "Pause random backgrounds"}
							onClick={() => {
								togglePaused();
							}}
						>
							{paused ? <PlayArrowIcon fontSize={"small"} /> : <PauseIcon fontSize={"small"} />}
						</IconButton>
					</Tooltip>
				</Stack>
			</Box>
			<GlobalStyles
				styles={{
					body: {
						backgroundColor: "#fff",
						backgroundImage: `url(${getImageUrl(num)})`,
						backgroundRepeat: "repeat",
					},
				}}
			/>
		</>
	);
};
