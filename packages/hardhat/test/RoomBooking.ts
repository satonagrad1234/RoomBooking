import { expect } from "chai";
import { network } from "hardhat";

const { ethers, networkHelpers } = await network.create();
const hour = 3600;

async function fixture() {
  const [coordinator, first, second] = await ethers.getSigners();
  const registry = await ethers.deployContract("RoomBooking");
  const address = await registry.getAddress();
  const student = await ethers.getContractAt("RoomBooking", address, first);
  const peer = await ethers.getContractAt("RoomBooking", address, second);
  const start = (Math.floor((await networkHelpers.time.latest()) / hour) + 4) * hour;
  return { registry, coordinator, first, second, student, peer, start };
}

describe("RoomBooking", () => {
  it("starts with the deployer as coordinator and empty pages", async () => {
    const { registry, coordinator } = await networkHelpers.loadFixture(fixture);
    expect(await registry.getCoordinator()).to.equal(coordinator.address);
    expect(await registry.getSummary()).to.deep.equal([0n, 0n, 0n]);
    expect(await registry.getSlots(0, 6)).to.deep.equal([]);
  });

  it("creates a slot, returns its fields and emits SlotCreated", async () => {
    const { registry, start } = await networkHelpers.loadFixture(fixture);
    await expect(registry.createSlot(1, start)).to.emit(registry, "SlotCreated").withArgs(1, 1, start);
    expect(await registry.getSlot(1)).to.deep.equal([1n, 1n, BigInt(start), ethers.ZeroAddress, false]);
  });

  it("rejects publication and closure by a participant", async () => {
    const { registry, student, start } = await networkHelpers.loadFixture(fixture);
    await expect(student.createSlot(1, start)).to.be.revertedWith("Only coordinator");
    await registry.createSlot(1, start);
    await expect(student.closeSlot(1)).to.be.revertedWith("Only coordinator");
  });

  it("rejects unknown rooms, partial hours and dates outside the window", async () => {
    const { registry, start } = await networkHelpers.loadFixture(fixture);
    await expect(registry.createSlot(4, start)).to.be.revertedWith("Unknown room");
    await expect(registry.createSlot(1, start + 1)).to.be.revertedWith("Use whole hours");
    await expect(registry.createSlot(1, start + 366 * 24 * hour)).to.be.revertedWith("Outside booking window");
    await expect(registry.createSlot(1, start - 8 * hour)).to.be.revertedWith("Outside booking window");
  });

  it("prevents duplicate room and hour even after closing the slot", async () => {
    const { registry, start } = await networkHelpers.loadFixture(fixture);
    await registry.createSlot(1, start);
    await expect(registry.createSlot(1, start)).to.be.revertedWith("Slot already exists");
    await registry.closeSlot(1);
    await expect(registry.createSlot(1, start)).to.be.revertedWith("Slot already exists");
    await registry.createSlot(2, start);
    expect((await registry.getSlots(0, 6)).length).to.equal(2);
  });

  it("reserves a free slot, stores its holder and emits BookingChanged", async () => {
    const { registry, student, first, start } = await networkHelpers.loadFixture(fixture);
    await registry.createSlot(1, start);
    await expect(student.book(1)).to.emit(registry, "BookingChanged").withArgs(1, first.address, true);
    expect((await registry.getSlot(1)).holder).to.equal(first.address);
    expect(await registry.getSummary()).to.deep.equal([1n, 1n, 0n]);
  });

  it("rejects a second claimant and a double submission", async () => {
    const { registry, student, peer, first, start } = await networkHelpers.loadFixture(fixture);
    await registry.createSlot(1, start);
    await student.book(1);
    await expect(peer.book(1)).to.be.revertedWith("Slot occupied");
    await expect(student.book(1)).to.be.revertedWith("Slot occupied");
    expect((await registry.getSlot(1)).holder).to.equal(first.address);
  });

  it("rejects two rooms at the same hour for one address", async () => {
    const { registry, student, peer, start } = await networkHelpers.loadFixture(fixture);
    await registry.createSlot(1, start);
    await registry.createSlot(2, start);
    await student.book(1);
    await expect(student.book(2)).to.be.revertedWith("Time conflict");
    await peer.book(2);
  });

  it("rejects cancellation by anyone except the current holder", async () => {
    const { registry, student, peer, start } = await networkHelpers.loadFixture(fixture);
    await registry.createSlot(1, start);
    await student.book(1);
    await expect(peer.cancel(1)).to.be.revertedWith("Only holder");
    await expect(registry.cancel(1)).to.be.revertedWith("Only holder");
  });

  it("cancels, releases the hour and lets the next participant reserve", async () => {
    const { registry, student, peer, first, second, start } = await networkHelpers.loadFixture(fixture);
    await registry.createSlot(1, start);
    await registry.createSlot(2, start);
    await student.book(1);
    await expect(student.cancel(1)).to.emit(registry, "BookingChanged").withArgs(1, first.address, false);
    expect((await registry.getAccountSlots(first.address, 0, 6)).total).to.equal(0);
    await student.book(2);
    await peer.book(1);
    expect((await registry.getSlot(1)).holder).to.equal(second.address);
  });

  it("maintains the account index after removing a middle reservation", async () => {
    const { registry, student, first, start } = await networkHelpers.loadFixture(fixture);
    for (let i = 0; i < 3; ++i) {
      await registry.createSlot(1, start + i * hour);
      await student.book(i + 1);
    }
    await student.cancel(2);
    const [page, total] = await registry.getAccountSlots(first.address, 0, 6);
    expect(page.map(slot => slot.id)).to.deep.equal([1n, 3n]);
    expect(total).to.equal(2);
    await student.cancel(3);
    expect((await registry.getAccountSlots(first.address, 0, 6)).total).to.equal(1);
  });

  it("closes an empty slot and forbids booking or closing it again", async () => {
    const { registry, student, start } = await networkHelpers.loadFixture(fixture);
    await registry.createSlot(1, start);
    await expect(registry.closeSlot(1)).to.emit(registry, "SlotClosed").withArgs(1);
    expect(await registry.getSummary()).to.deep.equal([1n, 0n, 1n]);
    await expect(student.book(1)).to.be.revertedWith("Slot closed");
    await expect(registry.closeSlot(1)).to.be.revertedWith("Slot closed");
  });

  it("rejects closing an occupied slot", async () => {
    const { registry, student, start } = await networkHelpers.loadFixture(fixture);
    await registry.createSlot(1, start);
    await student.book(1);
    await expect(registry.closeSlot(1)).to.be.revertedWith("Slot occupied");
  });

  it("disallows actions at or after the start time", async () => {
    const { registry, student, peer, start } = await networkHelpers.loadFixture(fixture);
    await registry.createSlot(1, start);
    await registry.createSlot(2, start);
    await student.book(1);
    await networkHelpers.time.increaseTo(start);
    await expect(student.cancel(1)).to.be.revertedWith("Slot has started");
    await expect(peer.book(2)).to.be.revertedWith("Slot has started");
    await expect(registry.closeSlot(2)).to.be.revertedWith("Slot has started");
  });

  it("bounds page size and handles empty pages and unknown identifiers", async () => {
    const { registry, start } = await networkHelpers.loadFixture(fixture);
    await registry.createSlot(1, start);
    await registry.createSlot(2, start);
    expect((await registry.getSlots(1, 1))[0].id).to.equal(2);
    expect(await registry.getSlots(2, 1)).to.deep.equal([]);
    await expect(registry.getSlots(0, 0)).to.be.revertedWith("Invalid page size");
    await expect(registry.getSlots(0, 25)).to.be.revertedWith("Invalid page size");
    await expect(registry.getSlot(0)).to.be.revertedWith("Unknown slot");
  });
});
