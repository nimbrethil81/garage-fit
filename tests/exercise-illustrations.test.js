const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
global.window = global;
require('../data/equipment.js');
require('../data/exercises.js');
require('../js/generator.js');
const ids = [
  'dumbbell-lateral-raise','dumbbell-romanian-deadlift','side-plank','skater-jumps','trx-reverse-lunge','trx-row',
  'supine-heel-slides','standing-knee-curls','seated-knee-extensions','shallow-knee-bends',
  'bent-knee-fallout','heel-toe-rocks','body-hoops','wall-ankle-dorsiflexion-rocks',
  'ankle-circles','open-close-gates','step-jacks','forward-back-aerobic-steps',
  'standing-side-bends','body-twists','alternating-hamstring-curl-steps',
  'standing-thoracic-rotation-with-reach','standing-wall-slides','controlled-shoulder-rotations',
  'walkout','pop-squat','lateral-lunge-high-jump','heisman','plyometric-lunge',
  'standing-quads','supine-hamstring-stretch','bent-knee-calf-stretch','kneeling-hamstring',
  'standing-calf-stretch','side-stretch','childs-pose','full-body-stretch','extended-puppy-pose',
  'butterfly-stretch'
].sort();
const base = path.join(__dirname, '..');
const manifest = require('../docs/exercise-artwork/manifest.json');
test('only the approved exercises resolve to safe canonical WebP paths', () => {
  assert.deepEqual(Object.values(GarageFitData.exercises).filter(e => GarageFitData.exerciseIllustration(e.id)).map(e => e.id).sort(), ids);
  for (const e of Object.values(GarageFitData.exercises)) {
    assert.equal(GarageFitData.exerciseIllustration(e.id), ids.includes(e.id) ? `assets/exercises/${e.id}.webp` : null);
  }
  for (const id of ['unknown','../trx-row','https://example.com','__proto__','heel-to-toe-rocks',null]) {
    assert.equal(GarageFitData.exerciseIllustration(id), null);
    assert.equal(GarageFitData.exerciseIllustrationRatio(id), null);
  }
});
test('illustrations do not add authored fields or alter catalogue contracts', () => {
  assert.deepEqual(GarageFitGenerator.validateCatalogue(GarageFitData.exercises), []);
  assert.throws(() => GarageFitData.buildExerciseCatalogue([{id:'x',illustrationUrl:'x'}]), /unknown exercise field/);
  for (const exercise of Object.values(GarageFitData.exercises)) assert.equal('illustration' in exercise, false);
});
test('all expected binaries retain verified integrity, format, alpha flag and bounded sizes', () => {
  assert.deepEqual(fs.readdirSync(path.join(base,'assets/exercises')).sort(), ids.map(id => id+'.webp'));
  assert.deepEqual(Object.keys(manifest).sort(), ids);
  for (const id of ids) {
    for (const [kind, file] of Object.entries(manifest[id])) {
      const bytes = fs.readFileSync(path.join(base, file.path));
      assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), file.sha256);
      assert.ok(bytes.length > 1000 && bytes.length <= (kind==='webp' ? 1000000 : 2000000));
      if (kind==='webp') {
        assert.equal(bytes.toString('ascii',0,4),'RIFF');
        assert.equal(bytes.readUInt32LE(4)+8,bytes.length);
        assert.equal(bytes.toString('ascii',8,12),'WEBP');
        const chunk = bytes.toString('ascii',12,16);
        let width, height;
        if (chunk==='VP8L') {
          assert.equal(bytes[20],0x2f);
          const header = bytes.readUInt32LE(21);
          assert.ok(header & (1 << 28), id+' has alpha');
          assert.equal(header >>> 29, 0);
          width = (header & 0x3fff) + 1;
          height = ((header >>> 14) & 0x3fff) + 1;
        } else {
          assert.equal(chunk,'VP8X');
          assert.ok(bytes[20] & 16, id+' has alpha');
          width = bytes.readUIntLE(24, 3) + 1;
          height = bytes.readUIntLE(27, 3) + 1;
        }
        assert.equal(GarageFitData.exerciseIllustrationRatio(id), width / height, id);
      } else if (kind==='png') assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
      else assert.equal(bytes.subarray(0,3).toString('hex'),'ffd8ff');
    }
  }
});
