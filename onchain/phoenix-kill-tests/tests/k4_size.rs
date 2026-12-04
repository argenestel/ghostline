//! K4: do Shroud's permissionless transactions fit in one v0 transaction (1,232 bytes)?
//! Sizes depend only on account counts, flags and data length, so unique placeholder keys stand in for
//! the real ones. Static keys: the fee payer and the invoked program ids; everything else is in an ALT.
use solana_hash::Hash;
use solana_instruction::{AccountMeta, Instruction};
use solana_message::{AddressLookupTableAccount, VersionedMessage, v0};
use solana_pubkey::Pubkey;

const PACKET: usize = 1_232;

fn size(payer: Pubkey, ixs: &[Instruction], alt: Option<&AddressLookupTableAccount>) -> usize {
    let alts: Vec<AddressLookupTableAccount> = alt.into_iter().cloned().collect();
    let msg = v0::Message::try_compile(&payer, ixs, &alts, Hash::default()).unwrap();
    let body = bincode::serialize(&VersionedMessage::V0(msg)).unwrap().len();
    1 + 64 + body // one signature
}

fn table(ixs: &[Instruction], payer: Pubkey) -> AddressLookupTableAccount {
    let programs: Vec<Pubkey> = ixs.iter().map(|i| i.program_id).collect();
    let mut addresses = vec![];
    for ix in ixs {
        for a in &ix.accounts {
            if a.pubkey != payer && !programs.contains(&a.pubkey) && !addresses.contains(&a.pubkey) {
                addresses.push(a.pubkey);
            }
        }
    }
    AddressLookupTableAccount { key: Pubkey::new_unique(), addresses }
}

fn ix(program: Pubkey, payer: Pubkey, n_writable: usize, n_readonly: usize, data_len: usize) -> Instruction {
    let mut accounts = vec![AccountMeta::new(payer, true)];
    accounts.extend((0..n_writable).map(|_| AccountMeta::new(Pubkey::new_unique(), false)));
    accounts.extend((0..n_readonly).map(|_| AccountMeta::new_readonly(Pubkey::new_unique(), false)));
    Instruction { program_id: program, accounts, data: vec![0; data_len] }
}

fn compute_budget() -> Instruction {
    let p = solana_pubkey::pubkey!("ComputeBudget111111111111111111111111111111");
    Instruction { program_id: p, accounts: vec![], data: vec![0; 9] }
}

#[test]
fn k4_transaction_sizes() {
    let payer = Pubkey::new_unique();
    let shroud = Pubkey::new_unique();
    for (n_gti, n_atb) in [(1usize, 1usize), (4, 4), (8, 8)] {
        // execute_fired: writable config, trader, stop, proof, phoenix global config, perp asset map, orderbook,
        // spline, trader indexes; readonly market, delegate, phoenix program, log authority, hawkeye, system.
        let exec = ix(shroud, payer, 8 + n_gti + n_atb, 6, 9);
        // check_stop: writable stop, sign PDA, mempool, execpool, computation, cluster, fee pool, clock;
        // readonly config, market, trader, delegate, phoenix program, global config, perp asset map, orderbook,
        // spline, hawkeye, mxe, comp def, system, arcium; + trader indexes (readonly for views).
        let check = ix(shroud, payer, 8, 14 + n_gti + n_atb, 17);
        for (name, main) in [("execute_fired", exec), ("check_stop", check)] {
            let ixs = vec![compute_budget(), compute_budget(), main];
            let legacy_like = size(payer, &ixs, None);
            let alt = table(&ixs, payer);
            let with_alt = size(payer, &ixs, Some(&alt));
            println!(
                "{name:14} gti={n_gti} atb={n_atb}: {legacy_like:5} bytes without ALT, {with_alt:4} with ALT ({} headroom)",
                PACKET as i64 - with_alt as i64
            );
            assert!(with_alt <= PACKET, "{name} does not fit with an ALT");
        }
    }
}
