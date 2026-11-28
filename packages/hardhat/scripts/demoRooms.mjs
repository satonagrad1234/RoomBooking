import { readFile } from "node:fs/promises";
import { Contract, JsonRpcProvider, isAddress, parseEther } from "ethers";

const deployment = JSON.parse(await readFile(new URL("../deployments/default/RoomBooking.json", import.meta.url), "utf8"));
const rpc = new JsonRpcProvider("http://127.0.0.1:8545");
const { chainId } = await rpc.getNetwork();
if (chainId !== 31337n) throw new Error("This script is restricted to local Hardhat 31337.");
const registry = new Contract(deployment.address, deployment.abi, rpc);
const owner = await registry.getCoordinator();

if (process.argv[2] === "--fund") {
  const wallet = process.argv[3];
  if (!wallet || !isAddress(wallet)) throw new Error("Supply the address of the temporary test wallet.");
  await rpc.send("hardhat_setBalance", [wallet, "0x" + parseEther("1").toString(16)]);
  console.log(`Local test gas credited: ${wallet}`);
} else if (process.argv[2] === "--seed") {
  if ((await registry.getSummary()).total !== 0n) throw new Error("Demo seed expects an empty registry.");
  const signer = await rpc.getSigner(owner);
  const latest = await rpc.getBlock("latest");
  const day = 86400;
  const localOffset = 5 * 3600;
  const tomorrowNoon = (Math.floor((latest.timestamp + localOffset) / day) + 1) * day - localOffset + 12 * 3600;
  const writer = registry.connect(signer);
  const schedule = [
    [1, 0], [2, 0], [3, 3600], [1, 7200], [2, day + 14400], [3, day + 18000], [1, day + 21600],
  ];
  for (const [room, offset] of schedule) {
    const tx = await writer.createSlot(room, tomorrowNoon + offset);
    await tx.wait();
  }
  const guest = await rpc.getSigner(1);
  await (await registry.connect(guest).book(3)).wait();
  await (await writer.closeSlot(4)).wait();
  console.log("Prepared seven slots, one initial reservation and one closed slot.");
}

console.log(`Hardhat ${chainId} | RoomBooking ${deployment.address}`);
console.log(`Coordinator ${owner}`);
const logs = await registry.queryFilter("*", 0);
for (const log of logs) {
  const decoded = registry.interface.parseLog(log);
  if (!decoded) continue;
  const receipt = await log.getTransactionReceipt();
  const block = await log.getBlock();
  console.log(`#${log.blockNumber} ${decoded.name} ${decoded.args.join(" ")} | status=${receipt.status} gas=${receipt.gasUsed}`);
  console.log(`  ${log.transactionHash} ${new Date(block.timestamp * 1000).toISOString()}`);
}
const summary = await registry.getSummary();
for (const slot of await registry.getSlots(0, 24)) {
  console.log(`Slot ${slot.id} | room ${slot.room} | ${new Date(Number(slot.startsAt) * 1000).toISOString()} | holder ${slot.holder} | closed=${slot.closed}`);
}
console.log(`Slots ${summary.total} | reserved ${summary.reserved} | closed ${summary.closed}`);
