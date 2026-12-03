// Dados dos capítulos/legiões. `model` = arquivo em public/models (gerado por tools/blender/export_lowpoly.py).
// model (opcional): modelo de herói do DoW no lugar do Chaos Marine comum (tools/dow/hero2glb.py -> chaos_lord / chaos_berserker / chaos_sorcerer)
const legion = (name, slug, motto, desc, primary, trim, model = `chaos_${slug}`) =>
  ({ name, model, side: 'chaos', motto, desc, primary, trim });

// Space Marines leais: modelos reais do Dawn of War, um por capítulo, com brasões próprios (tools/blender/export_lowpoly.py ... loyal). Salamanders/Iron Hands/Black Templars: brasão pintado por tools/blender/paint_emblems.py.
const loyal = (name, slug, motto, desc, primary, trim) =>
  ({ name, model: `sm_${slug}`, side: 'loyalist', motto, desc, primary, trim });

export const CHAPTERS = {
  ultramarines: loyal('Ultramarines', 'ultramarines', 'Courage and Honour',
    "XIII Legion, sons of Roboute Guilliman and lords of the realm of Ultramar. Authors of the Codex Astartes, they fight by the book: disciplined, versatile and unbroken.", 0x2149b3, 0xc9a227),
  bloodravens: loyal('Blood Ravens', 'bloodravens', 'Knowledge is Power',
    "A Chapter of uncertain origins from the Dawn of War, led by Chapter Master Azariah Kyras. They roam the Aurelian sector hunting relics and forbidden lore, and keep their secrets close.", 0x8a1414, 0xc9a227),
  bloodangels: loyal('Blood Angels', 'bloodangels', 'Flesh Tears',
    "IX Legion, sons of the angelic Sanguinius. Noble and swift, yet cursed by the Red Thirst and the Black Rage: the genetic flaw that drives them to madness.", 0xa01616, 0xc9a227),
  darkangels: loyal('Dark Angels', 'darkangels', 'Repent! For Tomorrow You Die!',
    "I Legion of the Lion El'Jonson. Caliban was torn apart by Luther's betrayal, and the Chapter hides this shame, hunting the Fallen so that none may confess it.", 0x1f4a2a, 0xd8d0b0),
  spacewolves: loyal('Space Wolves', 'spacewolves', 'For Russ and the Allfather!',
    "VI Legion of Leman Russ, from the ice world of Fenris. Boasters, brawlers and hunters in wolf-pelts, they follow their Great Wolf and answer to no one but the Emperor.", 0x7d8a96, 0xc9a227),
  imperialfists: loyal('Imperial Fists', 'imperialfists', 'Pain is an Illusion',
    "VII Legion of Rogal Dorn, who held the Imperial Palace during the Siege of Terra. Unrivalled in siege and fortification, stoic to the point of stubbornness.", 0xd0a81a, 0x1c1c21),
  ravenguard: loyal('Raven Guard', 'ravenguard', 'Victorious or Dead',
    "XIX Legion of Corvus Corax, left bleeding at Isstvan V. They have since turned to stealth and sabotage: ambush from the dark, strike and vanish.", 0x1a1a1f, 0xc9a227),
  whitescars: loyal('White Scars', 'whitescars', 'Swift as the Wind',
    "V Legion of Jaghatai Khan, riders of the steppes of Chogoris. They fight as a storm: bikes and fast assaults that hit, scatter and hit again from another side.", 0xe8e8e8, 0xc9a227),
  salamanders: loyal('Salamanders', 'salamanders', 'Forge and Flame',
    "XVIII Legion of Vulkan, from the volcanic world of Nocturne. Black-skinned and red-eyed, forgers of fine relics who protect the common folk over any conquest.", 0x1f7a3a, 0x1c1c21),
  ironhands: loyal('Iron Hands', 'ironhands', 'The Flesh is Weak',
    "X Legion of Ferrus Manus, 'The Gorgon'. Betrayed at Isstvan V, they hold the flesh to be weak and replace it with bionics, bound by clan and cold logic.", 0x3a3d42, 0xb8b8b8),
  blacktemplars: loyal('Black Templars', 'blacktemplars', 'Suffer Not the Unclean to Live',
    "Founded from the Imperial Fists by Sigismund, the first Emperor's Champion. They have no home: crusading fleets that seek the Emperor's glory and put the unclean to the sword.", 0x141416, 0xe8e8e8),
  blacklegion: legion('Black Legion', 'blacklegion', 'Death to the False Emperor',
    "Once the Sons of Horus, now sworn to Warmaster Abaddon the Despoiler. Their Long War from the Eye of Terror seeks the fall of the Imperium and the death of the false Emperor.", 0x1c1c21, 0xb88a1f, 'chaos_lord'),
  alphalegion: legion('Alpha Legion', 'alphalegion', 'Hydra Dominatus',
    "XX Legion, twin primarchs Alpharius and Omegon. Masters of infiltration and deceit, they fight through proxies and cults: no one knows who is Alpha Legion until it is too late.", 0x2f5d4a, 0x9aa7a0),
  wordbearers: legion('Word Bearers', 'wordbearers', 'Lorgar Aurelian',
    "XVII Legion of Lorgar, the first to worship the Dark Gods. Zealots led by Dark Apostles, they burn worlds in sacrifice and chant the Word of the Primarch.", 0x7a1010, 0xc9a227),
  ironwarriors: legion('Iron Warriors', 'ironwarriors', 'Iron Within, Iron Without',
    "IV Legion of Perturabo, bitter masters of the siege. Born on Olympia, they grind fortresses to dust with cold, brutal engineering, and trust only what can be built.", 0x5b5f66, 0xd4b21a),
  nightlords: legion('Night Lords', 'nightlords', 'Terror from the Dark',
    "VIII Legion of Konrad Curze, the Night Haunter. After Nostramo died they turned terror into a weapon, slaughtering by night to break an enemy's will before the first shot.", 0x1a2a55, 0xd7c25a),
  emperorschildren: legion("Emperor's Children", 'emperorschildren', 'Excess in All Things',
    "III Legion of Fulgrim, who sought perfection in all things until Slaanesh answered. Vain, cruel and addicted to sensation, they march to the screech of their sonic weapons.", 0x7a2f86, 0xe0a9d4, 'chaos_emperorschildren'),
  worldeaters: legion('World Eaters', 'worldeaters', 'Blood for the Blood God',
    "XII Legion of Angron, a gladiator driven mad by the Butcher's Nails. They fight for Khorne in endless fury, and no fortress or foe is too great for a blade and a roar.", 0x8a1c14, 0xb98a4a, 'chaos_berserker'),
  deathguard: legion('Death Guard', 'deathguard', 'Death to the Living',
    "XIV Legion of Mortarion, blessed by Nurgle with plague and rot. Slow, stubborn and nearly unkillable, they carry diseases the galaxy has no cure for.", 0x6b7a3a, 0xb8a869, 'chaos_deathguard'),
  thousandsons: legion('Thousand Sons', 'thousandsons', 'All is Dust',
    "XV Legion of Magnus the Red, once scholars of Prospero. Burned to dust by the Space Wolves, they are now sorcerers of Tzeentch led by Ahriman, kept alive by the Rubric.", 0x2a5fc4, 0xdeb63e, 'chaos_thousandsons'),
};
