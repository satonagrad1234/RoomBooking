// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

/// @notice Registry of one-hour room reservations. Each room and start time has at most one slot.
contract RoomBooking {
    struct Slot {
        uint256 id;
        uint8 room;
        uint64 startsAt;
        address holder;
        bool closed;
    }

    address private immutable coordinator;
    Slot[] private slots;
    uint256 private closedCount;
    uint256 private reservedCount;

    mapping(uint8 room => mapping(uint64 hour => bool)) private published;
    mapping(address holder => mapping(uint64 hour => uint256 slotId)) private heldByHour;
    mapping(address holder => uint256[]) private accountSlots;
    mapping(uint256 slotId => uint256 index) private accountIndex;

    event SlotCreated(uint256 indexed id, uint8 indexed room, uint64 startsAt);
    event BookingChanged(uint256 indexed id, address indexed holder, bool reserved);
    event SlotClosed(uint256 indexed id);

    modifier onlyCoordinator() {
        require(msg.sender == coordinator, "Only coordinator");
        _;
    }

    constructor() {
        coordinator = msg.sender;
    }

    function getCoordinator() external view returns (address) {
        return coordinator;
    }

    function getSummary() external view returns (uint256 total, uint256 reserved, uint256 closed) {
        return (slots.length, reservedCount, closedCount);
    }

    function getSlot(uint256 id) external view returns (Slot memory) {
        return slotAt(id);
    }

    function getSlots(uint256 offset, uint256 limit) external view returns (Slot[] memory page) {
        uint256 size = pageSize(slots.length, offset, limit);
        page = new Slot[](size);
        for (uint256 i = 0; i < size; ++i) page[i] = slots[offset + i];
    }

    function getAccountSlots(address holder, uint256 offset, uint256 limit)
        external
        view
        returns (Slot[] memory page, uint256 total)
    {
        uint256[] storage ids = accountSlots[holder];
        total = ids.length;
        uint256 size = pageSize(total, offset, limit);
        page = new Slot[](size);
        for (uint256 i = 0; i < size; ++i) page[i] = slots[ids[offset + i] - 1];
    }

    function createSlot(uint8 room, uint64 startsAt) external onlyCoordinator {
        require(room >= 1 && room <= 3, "Unknown room");
        require(startsAt > block.timestamp && startsAt <= block.timestamp + 365 days, "Outside booking window");
        require(startsAt % 1 hours == 0, "Use whole hours");
        require(!published[room][startsAt], "Slot already exists");

        published[room][startsAt] = true;
        uint256 id = slots.length + 1;
        slots.push(Slot(id, room, startsAt, address(0), false));
        emit SlotCreated(id, room, startsAt);
    }

    function book(uint256 id) external {
        Slot storage slot = slotAt(id);
        require(!slot.closed, "Slot closed");
        require(block.timestamp < slot.startsAt, "Slot has started");
        require(slot.holder == address(0), "Slot occupied");
        require(heldByHour[msg.sender][slot.startsAt] == 0, "Time conflict");

        slot.holder = msg.sender;
        heldByHour[msg.sender][slot.startsAt] = id;
        accountIndex[id] = accountSlots[msg.sender].length;
        accountSlots[msg.sender].push(id);
        ++reservedCount;
        emit BookingChanged(id, msg.sender, true);
    }

    function cancel(uint256 id) external {
        Slot storage slot = slotAt(id);
        require(slot.holder == msg.sender, "Only holder");
        require(block.timestamp < slot.startsAt, "Slot has started");

        uint256[] storage ids = accountSlots[msg.sender];
        uint256 index = accountIndex[id];
        uint256 last = ids.length - 1;
        // Move the final reservation into the gap to keep cancellation constant-time.
        if (index != last) {
            uint256 movedId = ids[last];
            ids[index] = movedId;
            accountIndex[movedId] = index;
        }
        ids.pop();
        delete accountIndex[id];
        delete heldByHour[msg.sender][slot.startsAt];
        delete slot.holder;
        --reservedCount;
        emit BookingChanged(id, msg.sender, false);
    }

    function closeSlot(uint256 id) external onlyCoordinator {
        Slot storage slot = slotAt(id);
        require(!slot.closed, "Slot closed");
        require(block.timestamp < slot.startsAt, "Slot has started");
        require(slot.holder == address(0), "Slot occupied");

        slot.closed = true;
        ++closedCount;
        emit SlotClosed(id);
    }

    function slotAt(uint256 id) private view returns (Slot storage slot) {
        require(id > 0 && id <= slots.length, "Unknown slot");
        return slots[id - 1];
    }

    function pageSize(uint256 total, uint256 offset, uint256 limit) private pure returns (uint256) {
        require(limit > 0 && limit <= 24, "Invalid page size");
        if (offset >= total) return 0;
        uint256 remaining = total - offset;
        return remaining < limit ? remaining : limit;
    }
}
