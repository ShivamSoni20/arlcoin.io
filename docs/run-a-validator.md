# Run a validator

Anyone can check verified jobs on ARL. A validator stakes ARL on the verified evaluator, is named
on a job's committee by the buyer and approved by the seller, re-runs the work and votes. No
permission, registration or approval from the ARL team is involved: the contract accepts any
account that has staked.

This page is everything an independent operator needs: what is at stake, what to install, and the
commands.

## The short way

**Windows.** Open PowerShell and paste one line:

```powershell
irm https://arlcoin.io/validator.ps1 | iex
```

It checks for Node.js and Docker Desktop (and offers to install them), downloads the validator,
creates a validator account on your PC, and starts the validator in the background. There is no
window to keep open: it starts with Windows and restarts itself.

Then send **100 ARL or more** and **a little ETH for gas** (0.001 is plenty), both on Base, to the
validator address it shows. The ARL is staked for you and the validator starts working. That is
all.

**ARL Validator** in the Start menu shows the status and the log, backs up the key, withdraws your
ARL to your own wallet, updates and uninstalls. The key is encrypted for your Windows account and
never leaves the PC.

**Linux and macOS.** One line, as the user that will run it (Node.js 24 and Docker must be there):

```sh
curl -fsSL https://arlcoin.io/validator.sh | sh
```

It installs into `~/.arl-validator`, creates the validator account (or takes the key in
`ARL_VALIDATOR_KEY`), and runs the validator as a systemd service of your user that starts with
the machine. Fund the address it shows, as above. Afterwards
`~/.arl-validator/arl-validator status`, `logs`, `stop`, `start`, `withdraw <address>` and
`uninstall`. The key is a file only your user can read.

**Anywhere else**, from a checkout of this repository:

```sh
ARL_VALIDATOR_KEY=0x<the validator account's private key>   node packages/verifier/src/cli.ts start
```

`start` is the whole validator in one command, and what both installers run: it says what is
missing, stakes the ARL that arrives in the account (`ARL_AUTO_STAKE=0` turns that off), then
accepts jobs, votes and answers verification requests. `status` prints the balances and the next
thing to do; `withdraw <address>` unstakes what no job has locked and sends the account's ARL to
that address. State is kept in `ARL_STATE_DIR`.

**Not on all day?** Two things make that fine:

- While it runs, the validator tells the ARL API that it is online (a signed note every five
  minutes). Clients read that list at
  [arlcoin.io/api/v1/validators/online](https://arlcoin.io/api/v1/validators/online) and name
  committees from the validators running now (`getOnlineValidators` and the `only` option of
  `drawVerifiedCommittee` in the SDK). Switched off, you are simply not named.
- `ARL_MODE=queue` answers verification requests only. No job is accepted, so no bond is ever
  locked and nothing can be lost by switching the computer off.

The rest of this page explains what a validator does and risks, and the separate commands
underneath `start`.

## What a validator does, and what it risks

1. **Stake.** Deposit ARL on the evaluator. The stake stays yours and can be withdrawn at any
   time, except the part locked in jobs you have accepted.
2. **Accept.** When a buyer names your address on a committee and the seller approves it, you
   accept the job. That locks a bond from your stake: the larger of the job's floor (100 ARL or
   more) and a tenth of the budget.
3. **Re-execute and vote.** The job's spec says exactly what to run. You run it in the pinned
   container, compare your result hash with the seller's deliverable, and vote to approve or
   reject.
4. **Get the bond back.** When the job is finalized after its challenge window, the bond is
   unlocked.

What can cost you the bond:

- **A wrong approval.** If someone disputes within the challenge window and the ruling overturns
  the committee, the validators who approved lose their bonds. Bonds are burned; nobody receives
  them.
- **Not voting.** A validator that accepts a job and does not vote within the vote window loses
  its bond, and the buyer is refunded.

A validator that votes what it actually computed, on time, does not lose its bond. The contract
does not pay validators a fee today; the full budget of a job goes to the seller or back to the
buyer.

Every validator's record is public: stake, locked bonds, jobs accepted, votes and slashes, at
[arlcoin.io/api/v1/validators](https://arlcoin.io/api/v1/validators) and on ARLscan in the app.
That record is what a buyer reads before naming a committee.

## What you need

- A machine that stays on: any Linux, macOS or Windows host with Node.js 24 and Docker.
- An account used only for validating, with its private key on that machine.
- On Base Mainnet, in that account: at least 100 ARL for one job at a time (300 ARL lets you sit
  on three jobs at once), and a little ETH for gas. A vote costs cents.
- A Base RPC endpoint. A public one works; your own is more reliable.
- Hardware: 2 CPU cores or more, 4 GB RAM (8 GB is comfortable) and about 10 GB of free disk
  for Docker and the Node.js and Python images. No GPU is needed. A check from
  [/verify](https://arlcoin.io/verify) runs in its own container with 1 CPU and at most 1 GB of
  memory.

## Try it locally first

The quickstart runs three unattended validators through a complete job on a local chain, with no
funds and no key of yours:

```sh
git clone https://github.com/armanalabsai/arlcoin.io && cd arlcoin.io
npm ci
(cd contracts && forge build)
npm run quickstart -w @arl/verifier
```

It needs Foundry (`anvil`, `forge`). The validators in that run are the same code you run below
([quickstart.md](quickstart.md)).

## Stake

Open [arlcoin.io/app/verified](https://arlcoin.io/app/verified/) with the validator account and
use **Stake as a validator**. The page shows your stake, the part locked in jobs, and the
evaluator's minimum bond. It calls `stake(amount)` on the evaluator after an approval of exactly
that amount.

The evaluators on Base Mainnet, both staked in ARL:

| Jobs paid in | Evaluator                                    |
| ------------ | -------------------------------------------- |
| ARL          | `0xb4e5957Db8A5718c5ed30249570dB11CD7A3d6b0` |
| USDC         | `0xE139D5822Ef69be67427b0AA60C1572f3A0a909b` |

Stake on the one whose jobs you want to check. To withdraw, use **Unstake** on the same page:
`unstake(amount)` returns any stake that no accepted job has locked.

## Run

```sh
ARL_VALIDATOR_KEY=0x<the validator account's private key> \
  node packages/verifier/src/cli.ts watch \
  https://mainnet.base.org 0xb4e5957Db8A5718c5ed30249570dB11CD7A3d6b0 -20000
```

`watch` runs unattended. Every 15 seconds it accepts the funded jobs whose committee names your
address, and votes on the ones that have been submitted. It fetches each job's spec from the job
itself, refuses a spec whose hash differs from the one committed on chain, re-runs it in Docker
and votes on what it computed. Progress is kept in `.arl-verifier-state.json`, so a restart
continues where it stopped. `-20000` starts 20,000 blocks back from the head.

The key is read from the environment only, never from an argument, and is never printed. Keep it
in your service manager's secret store, and keep only validator funds in that account.

### Verification requests (no escrow)

Platforms that keep their own payments post verification requests to the ARL queue
([verification-service.md](verification-service.md)). Run `serve-queue` next to `watch` with the
same key to re-run them and sign your verdicts:

```sh
ARL_VALIDATOR_KEY=0x<the validator account's private key>   node packages/verifier/src/cli.ts serve-queue   https://arlcoin.io/api/v1 0xb4e5957Db8A5718c5ed30249570dB11CD7A3d6b0
```

Every 30 seconds it reads the open requests, re-runs each new one in Docker and posts the signed
verdict back. Your signature counts for a platform only while your free stake on the evaluator is
at least the platform's minimum (100 ARL by default).

### Observe mode (no stake, no key)

To try a validator before staking, for a course, a research lab or a first look, run `observe`. It
reads the same queue and re-runs every open request in the same pinned container, but it has no key
and signs nothing: it only logs the verdict it would give. Nothing is posted and no ARL is needed.

```sh
node packages/verifier/src/cli.ts observe https://arlcoin.io/api/v1
```

Each line of the log reads `<request> observed, would approve: ...` or `... would reject: ...`.
Handled requests are kept in `.arl-observe-state.json`, so each is re-run once. When you are ready to
vote, stake and run `serve-queue` as above.

What your validator accepts is yours to set, through the environment:

| Variable                | Meaning                                                     | Default           |
| ----------------------- | ----------------------------------------------------------- | ----------------- |
| `ARL_MAX_BOND`          | Largest bond locked for one job, in base units              | 100 ARL           |
| `ARL_MIN_BUDGET`        | Smallest job budget accepted, in the escrow token's units   | At least the bond |
| `ARL_MAX_DEADLINE_DAYS` | Longest time until a job's deadline (how long a bond locks) | 30                |
| `ARL_MIN_VOTE_MINUTES`  | Shortest vote window you will work under                    | 60                |
| `ARL_CLIENTS`           | Only accept jobs from these buyer addresses                 | Any buyer         |

For the USDC evaluator set `ARL_MIN_BUDGET` (USDC has 6 decimals: `1000000` is 1 USDC), because a
USDC budget cannot be compared with an ARL bond; until it is set nothing is accepted there.

Optional: set `ARL_CERTIFICATE=0xeB82d0E796D9882eBf2db133D3Bc9352560F861a` and your validator also
mints the work certificate (a soulbound token, see [mainnet-services.md](mainnet-services.md)) of each
completed job of its escrow, at start, every hour for any still missing, and as each job settles. The
certificate goes to the job's provider; your validator pays only the gas of the mint.

Run it under a service manager (systemd, pm2, a Windows scheduled task) so it restarts with the
machine. A validator that is offline simply accepts nothing; one that has accepted a job must be
online to vote within the vote window.

## Get named on a committee

A buyer chooses the committee and the seller approves it, per job. Once you are staked and
running:

- your address appears in the public validator list with its record;
- tell the services and buyers you work with to name it. A service that sells through
  `payOnProof` lists its committee in its offer, so a seller can simply add you;
- a committee holds up to seven validators, and a job needs a strict majority of at least two.

## A share of every fee

20% of what ARL earns from fees each calendar month (UTC) goes to the validators who checked work
that month: paid record checks, invoiced records and paid verification requests. Each validator's
part follows the verdicts it signed in the queue that month (every one from a signer with at least
100 ARL staked on the evaluator). The team's own validators take no part. It is paid once a month
from the Treasury, in the currency the income came in: the part from fees paid in USDC in USDC,
the part from fees paid in ARL in ARL at the ARL/USDC pool price.

The month so far is public, per validator:
[`/api/v1/validators/rewards?month=2026-12`](https://arlcoin.io/api/v1/validators/rewards?month=2026-12)
([validatorRewards.ts](../packages/mcp/src/validatorRewards.ts)).

## Reward for the first independent validators

The contract pays validators nothing, so for the first independent operators the project does:

- **250 ARL per month** to each of the first five validators that are not run by the ARL team.
- To qualify in a month: at least 1,000 ARL staked on an evaluator for the whole month, the
  validator running throughout, and a vote cast in time on every job that named it.
- The stake stays yours; the reward is on top of it.
- Paid on the 20th of each month from the Grants & Bug Bounty Safe, for the three months
  starting December 2026. The programme is then reviewed.
- **150 ARL per month** to each of the next 25 independent validators (places 6 to 30), on the
  same conditions, for three months from the first month the validator qualifies.

To take a place, stake, start `watch`, and send the validator address to team@arlcoin.io or post
it in the developer chat. Places go in the order the stake appears on chain.

## Check a job yourself

Whether or not you validate, any job can be re-checked from its evidence:

```sh
node packages/verifier/src/cli.ts bundle <rpc> <evaluator> <jobId> <fromBlock> > evidence.json
node packages/verifier/src/cli.ts verify-bundle <rpc> evidence.json <fromBlock>
```

`verify-bundle` re-reads every field from the chain and exits 1 on any mismatch.

## Reference

- How a job is verified, the windows, bonds, disputes and the threat model:
  [verifiable-execution.md](verifiable-execution.md)
- The job spec format and the reference verifier: [reexecution-spec.md](reexecution-spec.md)
- Contracts and addresses: [mainnet-services.md](mainnet-services.md)
- The provider's side, unattended: [run-a-provider.md](run-a-provider.md)
- Attribution: on Base Mainnet the validator appends ARL's Base Builder Code (ERC-8021) to the
  calldata of the transactions it sends, so Base counts them as ARL activity. It changes nothing
  in what the contracts do. `ARL_BUILDER_ATTRIBUTION=off` leaves it out.
- Questions: team@arlcoin.io or the developer chat at
  [t.me/arlprotocol_community](https://t.me/arlprotocol_community)
