# Ghostline on devnet

Live since 2026-12-03.

| What | Address |
|---|---|
| paper_perps (mock venue) | `3YiPvueWE6VSDdyxvqhXmJneNQB8U7omAia4gb2J75Cj` |
| ghostline_mxe (Arcium MXE, cluster offset 456) | `27sevugC52iB78yAoskeNWJXT24Y1ZjoURQktBiHn4ej` |
| SOL-PERP market | `Hrjkuj1dKiPbkUAiERAR73xiq3gY8kcJbbTVtLTCp7tu` |
| Ghostline config | `7W14Toc1hDV5L4sMPq2sqS8fxQyTjW4jErtTSaRqY2b5` |
| Upgrade authority / admin | `BGWoqssaQxfj7k94m23sJuzcM6TrGmd15KGGctB3DY9a` |

## Build: SBPF v3 only

Devnet (Agave 4.5) refuses new deployments of SBPF v0/v1/v2 programs (SIMD-0500), with
`Detected sbpf_version required by the executable which are not enabled`. `anchor build` with
Solana 3.1.x produces v0, so build with the Agave 4.4.2 tools kept in `../.tools/` (gitignored):

```sh
export PATH=$HOME/projects/solhack/ghostline/.tools/solana-release/bin:$PATH   # solana 4.4.2, cargo-build-sbf 4.5 (platform-tools v1.57)
cargo-build-sbf --arch v3 --manifest-path paper-perps/programs/paper-perps/Cargo.toml --sbf-out-dir paper-perps/target/deploy
cargo-build-sbf --arch v3 --manifest-path ghostline_mxe/programs/ghostline_mxe/Cargo.toml --sbf-out-dir ghostline_mxe/target/deploy
```

`ghostline_mxe/vendor/solana-nostd-sha256` is a patched copy of an Arcium dependency. Its raw
`extern "C" fn sol_sha256` does not link on v3 (static syscalls), so it now imports the syscall from
`solana-define-syscall`. It is wired in through `[patch.crates-io]` in `ghostline_mxe/Cargo.toml`.

The 3.1.x `solana` CLI cannot parse v3 ELFs, so deploy with the 4.4.2 CLI as well.

## Deploy / redeploy

```sh
solana program deploy paper-perps/target/deploy/paper_perps.so --program-id paper-perps/target/deploy/paper_perps-keypair.json -u d
solana program deploy ghostline_mxe/target/deploy/ghostline_mxe.so --program-id ghostline_mxe/target/deploy/ghostline_mxe-keypair.json -u d
# first time only: MXE account + keys on Arcium devnet cluster 456
cd ghostline_mxe && arcium deploy --skip-deploy --cluster-offset 456 --recovery-set-size 4 \
  --keypair-path ~/.config/solana/id.json --program-keypair target/deploy/ghostline_mxe-keypair.json --program-name ghostline_mxe -u d
```

## Scripts (from `ghostline_mxe/`)

```sh
export RPC_URL=https://api.devnet.solana.com KEYPAIR=~/.config/solana/id.json CLUSTER_OFFSET=456
yarn ts-node scripts/setup.ts 150000000   # idempotent: market, config, comp def, circuit upload (resumes after 429s)
yarn ts-node scripts/smoke-devnet.ts      # full round trip with fresh wallets: arm, safe check, fire, execute
yarn ts-node scripts/keeper.ts            # standalone keeper
yarn ts-node scripts/inspect.ts           # dump every Ghost Stop and any stuck computation
```

The public devnet RPC rate-limits (429). Setup and the app retry, but a dedicated devnet RPC is smoother.

## Measured on devnet (2026-12-03)

- MPC check round trip: 4.4 s and 4.7 s in the smoke run, about 7 s in the browser.
- One check sat queued in the Arcium cluster for about 2 minutes before it completed. The program lets
  anyone replace a check that has been pending for more than 150 slots, and the in-tab keeper does that.
