// node scripts/test-director.mjs "your idea"  -> prints the screenplay the Director writes
import { directFirstPart } from "../lib/director.js";
const idea = process.argv[2] || "A Nigerian radio operator in 1944 Burma overhears a Japanese ambush being planned and must warn his platoon before dawn.";
const t = Date.now();
const { screenplay, model } = await directFirstPart({ idea, aspect: "9:16", genre: "WWII epic" });
console.log(JSON.stringify({ model, secs: (Date.now() - t) / 1000, screenplay }, null, 2));
