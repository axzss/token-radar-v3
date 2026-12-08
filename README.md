# token-radar-v3

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/axzss/token-radar-v3/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/axzss/token-radar-v3/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar v3: a program that reads a frozen snapshot of 758 DeFi protocols and ranks every pre-token one by what its launch would be worth — then hands in a dashboard a reader can actually farm from. The value model is fitted at runtime from the snapshot itself: a log-log regression of market cap on TVL over the protocols whose token already trades, a per-category tilt from the median log market-cap-per-TVL, a 7-day growth term, a tenure term, and launch odds that fall the longer a protocol has run with no token (on this snapshot 67% of protocols under a year old still record no token, but only 21% of the over-three-year ones do — a slow launcher reads as one). The board covers the whole 40-protocol watchlist plus every other pre-token protocol below the floor, 366 rows in all, each with a 7-step farm plan built from its own record: capital by TVL band, hold by age, gas cost by chain, a second position on its second chain when it runs on two. The dashboard recomputes every row's implied value from the row's own figures (`impliedOf` in `dashboard/app.js`) and prints whether the board agrees with its model — and it prints the model's held-out tests, good or bad: R² 0.36 on a random 80/20 split, below zero walk-forward. The model ranks; it does not forecast prices.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input token-radar-01-kit/input/snapshot.json
```

Node 22.18 or later, standard library only — nothing to install. The program reads the snapshot, writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` into the output directory, and writes nothing anywhere else. Open `out/dashboard/index.html` to use the board: search, filter by category, chain or lane, sort, and click any row for its model breakdown and farm plan.

---

<sub>Entered on [make.fun](https://make.fun/?ref=1409h78a&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
