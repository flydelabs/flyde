import json, os, re
from PIL import Image, ImageDraw, ImageFont

OUT = "/tmp/demo-out"
steps = json.load(open(f"{OUT}/steps.json"))
testlog = open(f"{OUT}/test-log.txt").read() if os.path.exists(f"{OUT}/test-log.txt") else ""
m = re.search(r"Tests\s+(\d+) passed", testlog)
tests_line = f"unit tests: {m.group(1)} passed (updateImportsOnRename.spec.ts)" if m else "unit tests: see test log"

W, H = 1280, 720
BG = (24, 24, 37); PANEL = (30, 30, 46); FG = (205, 214, 244); DIM = (147, 153, 178)
GREEN = (166, 227, 161); YELLOW = (249, 226, 175); BLUE = (137, 180, 250); RED = (243, 139, 168)
F = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
FB = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"
def font(sz, bold=False): return ImageFont.truetype(FB if bold else F, sz)

def base(title):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([40, 40, W-40, H-40], 16, fill=PANEL)
    d.ellipse([70, 66, 92, 88], fill=RED); d.ellipse([104, 66, 126, 88], fill=YELLOW); d.ellipse([138, 66, 160, 88], fill=GREEN)
    d.text((190, 64), title, font=font(26, True), fill=FG)
    return img, d

def code(d, x, y, lines, hl=None, size=27, lh=40):
    for i, ln in enumerate(lines):
        yy = y + i*lh
        if hl is not None and i == hl:
            d.rounded_rectangle([x-14, yy-4, W-90, yy+lh-6], 8, fill=(38, 60, 44))
        col = GREEN if (hl is not None and i == hl) else FG
        d.text((x, yy), ln, font=font(size), fill=col)

frames = []
img, d = base("Flyde PR #322 - demo")
d.text((90, 200), "When a .flyde file moves,", font=font(40, True), fill=FG)
d.text((90, 260), "imports that point at it break.", font=font(40, True), fill=FG)
d.text((90, 350), "This PR rewrites those import keys on rename,", font=font(28), fill=DIM)
d.text((90, 395), "so flows keep working after a move.", font=font(28), fill=DIM)
d.text((90, 500), "Recorded from a real run of the PR's helper + unit tests.", font=font(24), fill=BLUE)
frames.append((img, 3.0))

img, d = base("a.flyde - before the move")
d.text((90, 130), "proj/", font=font(27, True), fill=BLUE)
d.text((130, 170), "a.flyde        <- imports ./b.flyde", font=font(27), fill=FG)
d.text((130, 210), "b.flyde", font=font(27), fill=FG)
code(d, 90, 290, steps["before"].rstrip("\n").split("\n"))
frames.append((img, 4.5))

img, d = base("the move")
d.text((90, 220), "$ mv b.flyde nested/b.flyde", font=font(34, True), fill=YELLOW)
d.text((90, 320), "VS Code fires onDidRenameFiles.", font=font(28), fill=FG)
d.text((90, 370), "The extension's helper rewrites every", font=font(28), fill=DIM)
d.text((90, 415), "relative import key that pointed at the old path.", font=font(28), fill=DIM)
frames.append((img, 3.5))

img, d = base("a.flyde - after the move (actual helper output)")
after_lines = steps["after"].rstrip("\n").split("\n")
hl = next((i for i, l in enumerate(after_lines) if "nested/b.flyde" in l), None)
code(d, 90, 150, after_lines, hl=hl)
d.text((90, 480), "import key rewritten in place; node and", font=font(26), fill=GREEN)
d.text((90, 520), "package imports untouched.", font=font(26), fill=GREEN)
frames.append((img, 4.5))

img, d = base("verified in this run")
y = 160
for a in steps["assertions"]:
    mark = "PASS" if a["pass"] else "FAIL"
    d.text((90, y), f"[{mark}] {a['label']}", font=font(25), fill=GREEN if a["pass"] else RED)
    y += 52
d.text((90, y+20), tests_line, font=font(26, True), fill=BLUE)
frames.append((img, 4.0))

os.makedirs(f"{OUT}/frames", exist_ok=True)
with open(f"{OUT}/concat.txt", "w") as f:
    for i, (img, dur) in enumerate(frames):
        p = f"{OUT}/frames/f{i}.png"; img.save(p)
        f.write(f"file 'frames/f{i}.png'\nduration {dur}\n")
    f.write(f"file 'frames/f{len(frames)-1}.png'\n")
print("frames:", len(frames))
