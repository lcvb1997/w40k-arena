# Warhammer 40,000: Battlegrounds *(working title)*

A browser-based, PS1-style third-person Space Marine shooter with peer-to-peer multiplayer. Pick a chapter or Chaos legion, jump into an arena and fight for the first team to reach the kill goal.

> **Unofficial fan project.** Not affiliated with, endorsed by or sponsored by Games Workshop, Relic Entertainment or SEGA. See [Legal](#legal--credits).

## Features

- **19 playable factions** – 11 loyalist chapters (Ultramarines, Blood Ravens, Blood Angels, Dark Angels, Space Wolves, Imperial Fists, Raven Guard, White Scars, Salamanders, Iron Hands, Black Templars) and 8 Chaos legions (Black Legion, Alpha Legion, Word Bearers, Iron Warriors, Night Lords, Emperor's Children, World Eaters, Death Guard, Thousand Sons), each with its own model, motto and colours.
- **Hero select screen** with a lineup of marines and themed music.
- **Third-person combat** – bolter fire, reloading, jumping, running, aim zoom, hit reactions, kill feed with assists.
- **Team deathmatch** – Imperium vs. Chaos; each kill scores a point, first team to **50** wins. Players respawn after 4 seconds and slowly regenerate health when out of combat.
- **Command wheel** (hold `Q`) for voice-line callouts.
- **P2P multiplayer** – the player who creates a room acts as the host (WebRTC through [PeerJS](https://peerjs.com/)); others join with a room code. No dedicated server required.
- **Optional dedicated server** (Node + WebSocket) for hosting a permanent room.
- **PS1 aesthetic** – low-poly models, vertex snapping/affine-style shader, scanlines and vignette.
- **AI bots** with line-of-sight, strafing and range-keeping (currently set to `0` per side for testing, see `BOTS_PER_SIDE` in `src/battle.js`).

## Controls

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` / arrow keys | Move |
| Mouse | Camera |
| `Shift` | Run |
| `Space` | Jump |
| Left click | Shoot |
| Right click | Zoom |
| `R` | Reload |
| Hold `Q` | Command wheel |
| `Esc` | Pause |
| `←` `→`, `Enter` / double-click | Hero select: browse / confirm |

## Getting started

Requires [Node.js](https://nodejs.org/) 18+ (22 recommended).

```bash
npm install
npm run dev        # Vite dev server
npm run dev:lan    # same, but reachable from other devices on your network
```

Production build:

```bash
npm run build      # outputs to dist/
npm run preview    # preview the build locally
```

### Dedicated server (optional)

```bash
npm run build
npm run server     # serves dist/ and a WebSocket room on port 8787
```

Set `PORT` and `MAX_PLAYERS` environment variables to change the port (default `8787`) and player cap (default `32`).

### Deployment

The included GitHub Actions workflow (`.github/workflows/pages.yml`) builds and deploys the game to GitHub Pages on every push to `main`. The Vite `base` is `./`, so the build works from any sub-path.

## Project structure

```
index.html        Username page (first screen)
select.html       Character select, match UI and lobby (the game)
loadout.html      Primary weapon choice (preview, specs, test fire)
src/name_page.js  Username page logic
src/main.js       Game loop, input, lobby UI
src/battle.js     Match rules, bots, scoring, respawns
src/select.js     Hero select screen
src/chapters.js   Chapter / legion data
src/marine.js     Marine model, animation and weapon
src/world.js      Arena map and props
src/net.js        P2P (PeerJS) and WebSocket transport
src/room.js       Room / lobby logic (shared by browser host and server)
src/audio.js      Music, SFX and voice lines
server/           Optional dedicated Node server
tools/            Map checks, test bots and Blender export scripts
public/           Models (.glb), animations, audio and images
```

## Tech stack

[Three.js](https://threejs.org/) · [Vite](https://vite.dev/) · [PeerJS](https://peerjs.com/) · [ws](https://github.com/websockets/ws)

## License

The original source code is released under the [MIT License](LICENSE). The license **does not** cover third-party assets or Warhammer 40,000 intellectual property.

## Legal & credits

*Warhammer 40,000*, *Space Marine*, the names of all chapters and legions, and related lore, logos and imagery are the property of **Games Workshop Limited**. *Dawn of War* is the property of **Relic Entertainment / SEGA**. Some 3D models, animations, music and voice lines in `public/` originate from *Warhammer 40,000: Dawn of War* and remain the property of their respective owners.

This is a **non-commercial fan project** made for learning and entertainment. Do not sell it or use it commercially. If you are a rights holder and want something removed, please open an issue.
