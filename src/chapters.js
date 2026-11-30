// Dados dos capítulos/legiões. `model` = arquivo em public/models (gerado por tools/blender/export_lowpoly.py).
// model (opcional): modelo de herói do DoW no lugar do Chaos Marine comum (tools/dow/hero2glb.py -> chaos_lord / chaos_berserker / chaos_sorcerer)
const legion = (name, slug, motto, desc, primary, trim, model = `chaos_${slug}`) =>
  ({ name, model, side: 'chaos', motto, desc, primary, trim });

// Space Marines leais: modelos reais do Dawn of War, um por capítulo, com brasões próprios (tools/blender/export_lowpoly.py ... loyal). Salamanders/Iron Hands/Black Templars: brasão pintado por tools/blender/paint_emblems.py.
const loyal = (name, slug, motto, desc, primary, trim) =>
  ({ name, model: `sm_${slug}`, side: 'loyalist', motto, desc, primary, trim });

export const CHAPTERS = {
  ultramarines: loyal('Ultramarines', 'ultramarines', 'Courage and Honour',
    'Macragge blue with gold trim. Discipline and the Codex Astartes above all.', 0x2149b3, 0xc9a227),
  bloodravens: loyal('Blood Ravens', 'bloodravens', 'Knowledge is Power',
    'Deep red with the raven: hunters of relics and forbidden lore.', 0x8a1414, 0xc9a227),
  bloodangels: loyal('Blood Angels', 'bloodangels', 'Flesh Tears',
    'Blood red and gold. Nobility and the curse of the Red Thirst.', 0xa01616, 0xc9a227),
  darkangels: loyal('Dark Angels', 'darkangels', 'Repent! For Tomorrow You Die!',
    'Dark green and ancient secrets: the First Legion and the Fall of Caliban.', 0x1f4a2a, 0xd8d0b0),
  spacewolves: loyal('Space Wolves', 'spacewolves', 'For Russ and the Allfather!',
    'Wolf grey of Fenris. Fierce, brave and stubborn warriors.', 0x7d8a96, 0xc9a227),
  imperialfists: loyal('Imperial Fists', 'imperialfists', 'Pain is an Illusion',
    'Imperial yellow: masters of siege and defence.', 0xd0a81a, 0x1c1c21),
  ravenguard: loyal('Raven Guard', 'ravenguard', 'Victorious or Dead',
    'Black ambush armour: swift strikes from the shadows.', 0x1a1a1f, 0xc9a227),
  whitescars: loyal('White Scars', 'whitescars', 'Swift as the Wind',
    'White of Chogoris: fast cavalry and lightning raids.', 0xe8e8e8, 0xc9a227),
  salamanders: loyal('Salamanders', 'salamanders', 'Forge and Flame',
    'Green of Nocturne: protectors of humanity and artisans of fire and hammer.', 0x1f7a3a, 0x1c1c21),
  ironhands: loyal('Iron Hands', 'ironhands', 'The Flesh is Weak',
    'Black and iron grey: the weakness of flesh exchanged for machine.', 0x3a3d42, 0xb8b8b8),
  blacktemplars: loyal('Black Templars', 'blacktemplars', 'Suffer Not the Unclean to Live',
    'Black crusaders beneath the templar cross, in endless holy war.', 0x141416, 0xe8e8e8),
  blacklegion: legion('Black Legion', 'blacklegion', 'Death to the False Emperor',
    "Black armour with gold trim, beneath the Eye of Horus. Abaddon's Long War.", 0x1c1c21, 0xb88a1f, 'chaos_lord'),
  alphalegion: legion('Alpha Legion', 'alphalegion', 'Hydra Dominatus',
    'The Hydra: infiltration, deception and a thousand faces.', 0x2f5d4a, 0x9aa7a0),
  wordbearers: legion('Word Bearers', 'wordbearers', 'Lorgar Aurelian',
    'Chaos fanatics, blood red and dark faith.', 0x7a1010, 0xc9a227),
  ironwarriors: legion('Iron Warriors', 'ironwarriors', 'Iron Within, Iron Without',
    'Masters of siege, metallic grey and hazard stripes.', 0x5b5f66, 0xd4b21a),
  nightlords: legion('Night Lords', 'nightlords', 'Terror from the Dark',
    'Night hunters, dark blue and lightning.', 0x1a2a55, 0xd7c25a),
  emperorschildren: legion("Emperor's Children", 'emperorschildren', 'Excess in All Things',
    'Corrupted perfection: purple and pink.', 0x7a2f86, 0xe0a9d4, 'chaos_emperorschildren'),
  worldeaters: legion('World Eaters', 'worldeaters', 'Blood for the Blood God',
    "Khorne's frenzy, red and bronze.", 0x8a1c14, 0xb98a4a, 'chaos_berserker'),
  deathguard: legion('Death Guard', 'deathguard', 'Death to the Living',
    "Rotten green and Nurgle's plague.", 0x6b7a3a, 0xb8a869, 'chaos_deathguard'),
  thousandsons: legion('Thousand Sons', 'thousandsons', 'All is Dust',
    'Blue and gold: sorcerers of the Legion of Magnus the Red, masters of the Warp.', 0x2a5fc4, 0xdeb63e, 'chaos_thousandsons'),
};
