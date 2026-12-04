# Shroud on devnet

Live since 2026-12-03.

| What | Address |
|---|---|
| paper_perps (mock venue) | `3YiPvueWE6VSDdyxvqhXmJneNQB8U7omAia4gb2J75Cj` |
| ghostline_mxe (Arcium MXE, cluster offset 456) | `27sevugC52iB78yAoskeNWJXT24Y1ZjoURQktBiHn4ej` |
| SOL-PERP market | `Hrjkuj1dKiPbkUAiERAR73xiq3gY8kcJbbTVtLTCp7tu` |
| Shroud config | `7W14Toc1hDV5L4sMPq2sqS8fxQyTjW4jErtTSaRqY2b5` |
| Upgrade authority / admin | `BGWoqssaQxfj7k94m23sJuzcM6TrGmd15KGGctB3DY9a` |

## Build: SBPF v3 only

Devnet (Agave 4.5) refuses new deployments of SBPF v0/v1/v2 programs (SIMD-0500), with
`Detected sbpf_version required by the executable which are not enabled`. `anchor build` with
Solana 3.1.x produces v0, so build with the Agave 4.4.2 tools kept in `../.tools/` (gitignored):

```sh
export PATH=$HOME/projects/solhack/ghostline/.tools/solana-release/bin:$PATH   # solana 4.4.2, cargo-build-sbf 4.5 (platform-tools v1.57)
(cd ghostline_mxe && arcium build --skip-program --skip-keys-sync)
cargo-build-sbf --arch v3 --manifest-path paper-perps/programs/paper-perps/Cargo.toml --sbf-out-dir paper-perps/target/deploy
cargo-build-sbf --arch v3 --manifest-path ghostline_mxe/programs/ghostline_mxe/Cargo.toml --sbf-out-dir ghostline_mxe/target/deploy
```

`ghostline_mxe/vendor/solana-nostd-sha256` is a patched copy of an Arcium dependency. Its raw
`extern "C" fn sol_sha256` does not link on v3 (static syscalls), so it now imports the syscall from
`solana-define-syscall`. It is wired in through `[patch.crates-io]` in `ghostline_mxe/Cargo.toml`.

The 3.1.x `solana` CLI cannot parse v3 ELFs, so deploy with the 4.4.2 CLI as well.

Generate the IDLs used by the TypeScript scripts with Anchor 1.0.2.

```sh
(cd paper-perps && anchor idl build -p paper_perps -o target/idl/paper_perps.json -t target/types/paper_perps.ts)
(cd ghostline_mxe && anchor idl build -p ghostline_mxe -o target/idl/ghostline_mxe.json -t target/types/ghostline_mxe.ts)
```

## Upgrade the existing devnet programs

```sh
export RPC_URL=https://api.devnet.solana.com KEYPAIR="$HOME/.config/solana/id.json" CLUSTER_OFFSET=456
solana program deploy paper-perps/target/deploy/paper_perps.so --program-id 3YiPvueWE6VSDdyxvqhXmJneNQB8U7omAia4gb2J75Cj --keypair "$KEYPAIR" --url "$RPC_URL"
solana program deploy ghostline_mxe/target/deploy/ghostline_mxe.so --program-id 27sevugC52iB78yAoskeNWJXT24Y1ZjoURQktBiHn4ej --keypair "$KEYPAIR" --url "$RPC_URL"
(cd ghostline_mxe && yarn ts-node scripts/setup.ts 150000000)
```

Use the existing upgrade authority and MXE authority signer. Setup reuses the live market, oracle, config, and MXE. It initializes the `check_stop_bound` computation definition and uploads/finalizes `build/check_stop_bound.arcis`. Owners must re-arm stops under the new `stop_v3` seed after upgrading.

For a first-time installation, initialize the MXE after the programs are deployed and before running setup.

```sh
(cd ghostline_mxe && arcium deploy --skip-deploy --cluster-offset 456 --recovery-set-size 4 \
  --keypair-path "$KEYPAIR" --program-keypair target/deploy/ghostline_mxe-keypair.json --program-name ghostline_mxe -u d)
```

## Scripts (from `ghostline_mxe/`)

```sh
export RPC_URL=https://api.devnet.solana.com KEYPAIR=~/.config/solana/id.json CLUSTER_OFFSET=456
# The optional oracle argument sets the oracle authority. Omit it to preserve the current authority on upgrades.
yarn ts-node scripts/setup.ts <initial-mark-micro-usd> [oracle-pubkey]
# Relayer, keeper and labelled bots in one process. Keys come from the gitignored repo-root .keys/ folder.
yarn ts-node scripts/operator.ts                          # ROLES=relayer,keeper,bots BOTS=8 PACE=3
yarn ts-node scripts/status.ts                            # mark age, private stops, proof count
```

`operator.ts` roles:
- **relayer** posts the median SOL/USD of Coinbase, Binance and Kraken as the mark (oracle authority `.keys/oracle.json`).
  Orders need a mark newer than 150 slots, so the venue stops trading if the relayer stops.
- **keeper** (`.keys/keeper.json`, permissionless) runs MPC checks when the mark leaves a stop's checked range
  (10 min heartbeat otherwise), executes fired stops (writing a `Proof`), liquidates, and cranks public stops.
  Budget roughly 0.25 SOL/hour of fees on devnet.
- **bots** (`.keys/bots/`) trade with private and public stops. They are listed in `app/public/bots.json`
  and labelled "Bot" in the app; their PnL is real on-chain PnL against the venue.

`PACE` slows every loop; it defaults to 3 on the public RPC, which rate-limits hard (429). Use a dedicated devnet RPC
(`RPC_URL` here, `VITE_RPC_URL` in `app/.env.local`) and `PACE=1` for a livelier market.
RPC airdrops are closed on devnet (HTTP 410); fund wallets from https://faucet.solana.com.

## Measured on devnet (2026-12-03)

- MPC check round trip: 4.4 s and 4.7 s in the smoke run, about 7 s in the browser.
- One check sat queued in the Arcium cluster for about 2 minutes before it completed. The program lets
  anyone replace a check that has been pending for more than 150 slots, and the in-tab keeper does that.
