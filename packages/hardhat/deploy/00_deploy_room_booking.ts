import { artifacts, deployScript } from "../rocketh/deploy.js";

export default deployScript(
  async env => {
    await env.deploy("RoomBooking", {
      account: env.namedAccounts.deployer,
      artifact: artifacts.RoomBooking,
      args: [],
    });
  },
  { tags: ["RoomBooking"] },
);
