"use client";

import { RainbowKitProvider, lightTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppProgressBar as ProgressBar } from "next-nprogress-bar";
import { Toaster } from "react-hot-toast";
import { WagmiProvider } from "wagmi";
import { RoomHeader } from "~~/components/rooms/RoomBooking";
import { BlockieAvatar } from "~~/components/scaffold-eth";
import { wagmiConfig } from "~~/services/web3/wagmiConfig";

const ScaffoldEthApp = ({ children }: { children: React.ReactNode }) => {
  return (
    <>
      <div className="rb-app flex min-h-screen flex-col">
        <RoomHeader />
        <main className="relative flex flex-col flex-1">{children}</main>
        <footer className="rb-width rb-footer">Бронь аудиторий · Командный проект · Основы технологии блокчейн</footer>
      </div>
      <Toaster />
    </>
  );
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
    },
  },
});

const walletTheme = lightTheme({ accentColor: "#28527a", borderRadius: "small", overlayBlur: "none" });

export const ScaffoldEthAppWithProviders = ({ children }: { children: React.ReactNode }) => {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <ProgressBar height="2px" color="#28527a" />
        <RainbowKitProvider avatar={BlockieAvatar} theme={walletTheme} locale="ru-RU">
          <ScaffoldEthApp>{children}</ScaffoldEthApp>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
};
