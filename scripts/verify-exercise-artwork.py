"""Developer image decoding check (Python Pillow); no browser dependency."""
from pathlib import Path
from PIL import Image, ImageChops
import json
root = Path(__file__).resolve().parents[1]
manifest = json.loads((root / 'docs/exercise-artwork/manifest.json').read_text())
legacy = {'dumbbell-lateral-raise', 'dumbbell-romanian-deadlift', 'side-plank',
          'skater-jumps', 'trx-reverse-lunge', 'trx-row'}
for name, files in manifest.items():
    webp_path = root / files['webp']['path']
    with Image.open(root / files['png']['path']) as reference, Image.open(webp_path) as production:
        reference.load()
        production.load()
        assert reference.format == 'PNG' and production.format == 'WEBP'
        assert reference.size == production.size
        assert production.getchannel('A').getextrema() == (0, 255)
        alpha = reference.getchannel('A')
        assert not ImageChops.difference(alpha, production.getchannel('A')).getbbox()
        if name in legacy:
            print(name, production.size, 'decoded; alpha matches reference')
            continue
        assert production.size == (1122, 1402), name
        assert webp_path.read_bytes()[12:16] == b'VP8L', name
        difference = ImageChops.difference(reference.convert('RGB'), production.convert('RGB'))
        visible = alpha.point(lambda value: 255 if value else 0)
        assert not Image.composite(difference, Image.new('RGB', reference.size), visible).getbbox(), name
        print(name, production.size, 'lossless; alpha and visible RGB match reference')
