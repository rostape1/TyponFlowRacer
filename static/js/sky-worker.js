/** Works out the sky the boats mirror (sky3d.js) off the page's thread: about 0.2 s of arithmetic, which froze the replay each time the sun had moved a degree. */
import { skyEquirect, threeDir } from './sky3d.js';
onmessage = ({ data: { w, h, sun, cloud } }) => { const rgb = skyEquirect(w, h, sun, cloud, threeDir); postMessage(rgb, [rgb.buffer]); };
