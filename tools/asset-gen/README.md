# Props from a picture

Turns one picture of a buoy, a race mark or a dock item into a 3D model for the Vision Pro app. Everything runs on
your Mac, and this workflow does not upload your picture. (ComfyUI's own page does contact its makers' servers.)

```
picture ──► ComfyUI + Hunyuan3D 2.1 ──► prop.glb ──► Blender (glb_to_usdz.py) ──► prop.usdz ──► RealityKit
            shape, no colours           ~100,000s     real size, few triangles,
                                        of triangles  plain paint
```

Not for Typon: her body is built from measured tables (`tools/build_boat.py`), and these tools never touch it.

## Before you ship anything: the licence

*Checked 22 Dec 2026 against the
[licence text](https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1/blob/main/LICENSE). This is a reading, not legal
advice.*

You may use Hunyuan3D in a game you sell or give away, free of charge, **but not everywhere**:

- **Excluded: the whole European Union, the United Kingdom and South Korea.** This covers the props as well as the
  model. Section 5(c): you must not "use, reproduce, modify, distribute, or display" the model's **output** outside
  the allowed territory. So an app holding these props must not be offered in those countries' App Stores.
- **Do not commit the props to this repo or put them on the website.** The repo is public and GitHub Pages serves
  the whole world, the excluded countries included. The app's race files are downloaded from there, so a prop
  must travel inside the app itself, not in `static/races/vision/`.
- Tencent claims no rights in what you make (6d). You are responsible for it.
- Don't use the props to train or improve another AI model (5b).
- A company whose products had over 1 million monthly users when 2.1 came out (June 2025) needs Tencent's permission
  first (4).
- Put a line in the credits. The rules on naming who provides the product (3e) and on marking AI-made content
  (policy item 12) may apply to a game; this covers both: *"Some 3D props were made with AI (Tencent Hunyuan 3D
  2.1). This app is made by <your name>. Tencent is not affiliated with it and does not endorse it."*
- If you give anyone the **model** itself, more rules apply (3). Shipping only props does not do that.

If you want to sell in Europe, the UK or South Korea, do not use these props there. Model those by hand, or
use a generator with a freer licence. ComfyUI also runs Microsoft's TRELLIS.2 (MIT licence, no excluded countries),
but its makers ask for an NVIDIA card with 24 GB, so it was not chosen for a Mac.

## Which model, and why

| | **Hunyuan3D 2.1 (used here)** | Hunyuan3D 2.0 | 2.5, 3.0 and later |
|---|---|---|---|
| Runs on your Mac in ComfyUI | yes, built in | yes, built in | no, online service only |
| Download | 7.37 GB | 4.93 GB | none |
| Memory for the shape (Tencent's figure) | 10 GB | 6 GB | |
| Excluded countries | EU, UK, South Korea | the same | see the service's terms |

2.1 is the newest one you can run yourself. The file is
[`hunyuan_3d_v2.1.safetensors`](https://huggingface.co/Comfy-Org/Hunyuan-3D-2.1), 7,365,943,290 bytes, from
ComfyUI's own makers. (Older links say `hunyuan3D_2.1_repackaged`: the same place, renamed.)

**Memory.** Tencent's 10 GB was measured on a graphics card. A Mac shares its memory with everything else, so
our estimate is: 24 GB or more is comfortable, 16 GB is tight, 8 GB is too little. Neither ComfyUI nor Tencent
publishes a figure for Macs.

**No colours.** ComfyUI's built-in Hunyuan3D makes the shape only. The Blender step paints it.

## Set up (once)

You need [ComfyUI](https://docs.comfy.org/installation/manual_install) in `~/ComfyUI` and
[Blender](https://www.blender.org/download/) 5.3. Then, from the repo:

```bash
tools/asset-gen/setup_mac.sh
```

It checks the Mac, ComfyUI and Blender, shows where the model comes from and how big it is, and downloads only if
you type `yes`. It also puts two things into ComfyUI: the workflow, and a small add-on, `typon_mac_moe_fix.py`,
without which Hunyuan3D 2.1 runs out of memory on a Mac around step 9 of 30 (`P53` in `docs/pitfalls.md`). Restart
ComfyUI after the first run. Run it again whenever you like: it checks what is there, and a download that stopped
carries on. To look without changing anything, add `--check`. If ComfyUI is somewhere else:

```bash
COMFYUI_DIR=/path/to/ComfyUI tools/asset-gen/setup_mac.sh
```

## Make a prop

**1. Get a good picture.** This matters most. One object, all of it in view, from slightly above, in even light. Cut
the background out: in the Mac's Preview, Tools → Remove Background, then export as PNG. Without a cut-out, the
background must be plain white. Use your own photo, or one you have the rights to. A cut-off or mid-movement
picture makes a flat slab, not the object: a crew member photographed mid-tack came out as a block 0.6 m deep. For
a person: head to feet, standing straight, arms out to the sides, hands fully in the picture, feet apart (with
the feet together Hunyuan joins the thighs), in shade or cloud (sun bakes hard shadows into the colours).

**2. Make the shape.** Start ComfyUI the usual way, with its add-ons on (`--disable-all-custom-nodes` also turns
off the memory fix):

```bash
cd ~/ComfyUI && .venv/bin/python main.py
```

(or `venv/bin/python`, or your usual way). Open http://127.0.0.1:8188, then Workflows → `typon_picture_to_glb`.
Choose your picture in box 1 and press Run. The GLB is saved in `~/ComfyUI/output/typon-props/`. If the shape is
wrong, run again for another try, or use a better picture.

**3. Make it ready for the app.** From the repo, for a 1.8 m orange buoy with a white band, floating 0.4 m deep:

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b --python-exit-code 1 -P tools/asset-gen/glb_to_usdz.py -- \
  ~/ComfyUI/output/typon-props/prop_00001_.glb ~/Documents/typon-props/buoy.usdz \
  --height 1.8 --waterline 0.4 --color '#e8641b' --band '0.6-0.7=#ffffff'
```

The last line it prints is the result: triangles, size in metres, file size. It reads the file back and stops with
an error if the size is not what you asked for. ComfyUI's meshes come with folded triangles that Blender can't
reduce, so the script first builds a new, clean skin over the same shape (8 mm detail on a 2 m object) and says so
(`P54`).

| Option | Meaning |
|---|---|
| `--height`, `--width` or `--longest` | the real size in metres: give exactly one, from a tape measure |
| `--triangles` | the most it may have, 5000 if not given. Try 1500 for small dock items |
| `--color` | the main colour |
| `--band LOW-HIGH=COLOR` | another colour over part of the height, 0 = bottom, 1 = top. Repeat for more bands |
| `--finish` | `plastic` (if not given), `paint`, `rubber`, `wood`, `metal`: how shiny it is |
| `--waterline` | how deep it sits, in metres. The model's zero height is then the water |
| `--turn` | turn it, in degrees counterclockwise from above |
| `--drop-loose` | specks smaller than this % of the longest side are removed (3 if not given; 0 keeps all) |

**4. Look at it.** Select the USDZ in Finder and press space.

**5. Use it in the app.** Add the USDZ to the app in Xcode, then:

```swift
let buoy = Entity()
buoy.addChild(try await Entity(named: "buoy"))   // move and turn the outer one
```

Keep the outer `Entity`: the loaded one may hold the turn that stands the model upright, so setting its rotation
could lay it on its side. One unit is a metre, up is +y, and the side seen in the picture faces +z.

## Make a crew figure that moves

The first one, the helmsman (Dec 2026), was made this way. Each crew member needs their own photo. Everything
made here stays in `~/Documents/typon-props/`, outside the repo, for the licence above: the figures may go only
into the US-only Vision app, never into `static/`, the AR dioramas or the website. The old code-built crew stay;
the plan is a switch in the app to compare the two.

**1. The photo.** One person, head to feet, standing straight, **arms out to the sides** (a T pose), hands fully in
the picture, **feet apart** (with them together Hunyuan joins the thighs), plain white background, **in shade or
cloud** (sun bakes the cap's shadow into the face). A side view of the head helps the colours later.

**2. Cut it out.** For a photo on white:

```bash
~/ComfyUI/venv/bin/python tools/asset-gen/crew_cutout.py photo.webp ~/ComfyUI/input/crew_<name>.png
```

**3. The shape.** In ComfyUI, `typon_picture_to_glb` with that picture (about 6 to 10 minutes), then set the real
height, with more triangles than a prop:

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b --python-exit-code 1 -P tools/asset-gen/glb_to_usdz.py -- \
  ~/ComfyUI/output/typon-props/<name>_00001_.glb ~/Documents/typon-props/crew_<name>_shape.usdz \
  --height 1.80 --triangles 8000 --color '#8a929a' --finish rubber
```

**4. Colours (Muse).** So far another agent, Muse, painted the photo onto the shape as a front and back picture,
and added a first skeleton. Its skeleton is thrown away in the next step, so only its colours matter. Apple's
viewers ignore per-point colours, so the colours must be a picture (a texture).

**5. Clean the picture**, so the top of the cap and the shoulders don't come out grey or white, and the sun's
shadows are softer (Apple Vision finds the person; needs the Mac's `swift`):

```bash
unzip -j -o muse_figure.usdz '*.png' -d /tmp/crew_<name>
~/ComfyUI/venv/bin/python tools/asset-gen/crew_texture.py /tmp/crew_<name>/<texture>.png \
  ~/Documents/typon-props/crew_<name>_texture.png
```

**6. The skeleton and the test move:**

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b --python-exit-code 1 -P tools/asset-gen/crew_rig.py -- \
  muse_figure.usdz ~/Documents/typon-props/crew_<name> --texture ~/Documents/typon-props/crew_<name>_texture.png
```

It measures the joints from the figure (how, at the top of `crew_rig.py`), prints them, and writes
`crew_<name>.usdz` and `.glb`. Check them: AirDrop the USDZ to the Vision Pro, or select it on the Mac and press
space. The elbows and knees must bend at the elbows and knees in the 3-second move.

**Known limits.** The hands are mittens and the face is soft (Hunyuan, and 8,000 triangles); the sides of the arms
and legs smear a little (front and back pictures only); thighs joined above the knee stretch if the legs spread.

**Not done yet:** driving the figures from the crew's real moves (`static/js/crew.js`, copied in the Vision app's
`CrewWork.swift`) and the switch between old and new crew in the app.

## Tested, and not tested

Tested on a Mac, 21 Dec 2026: an M4 Max with 48 GB, macOS 27.4, ComfyUI 0.37.0, PyTorch 2.11, Blender 5.3.1.

- `setup_mac.sh`: the check, the real 7.37 GB download (3.5 minutes) and its fingerprint, the workflow copy.
- Picture to GLB: a test buoy in 10 min 23 s, and a crew figure in 5 min 46 s, with the model already loaded.
  About 13 s per sampling step, then a few minutes for the mesh. Swap stayed near 5 GB and at least 23% of memory
  stayed free. Without the add-on, all three runs failed at step 9 or 10.
- `glb_to_usdz.py` in the Blender app, 10 s: the buoy at 4,896 triangles and 224 KB, 1.800 m high.
- Not yet: the props in RealityKit inside the app, or on the headset.

Tested on Linux, before the Mac run:

- `glb_to_usdz.py` in Blender 5.3.1's Python package, on simple stand-in shapes. It missed the folded triangles of
  real ComfyUI meshes, which only showed on the Mac.
- The workflow in ComfyUI 0.49.0: it loads and every box connects.
- `setup_mac.sh` with stand-ins for the Mac's commands and a small fake model.
