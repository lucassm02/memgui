import { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { Navigate, Route, Routes } from "react-router-dom";
import AlertModal from "@/ui/components/AlertModal";
import ConnectionHome from "@/ui/components/ConnectionHome";
import ConnectionModal from "@/ui/components/ConnectionModal";
import Header from "@/ui/components/Header";
import KeyList from "@/ui/components/KeyList";
import KeyModal from "@/ui/components/KeyModal";
import LoadingModal from "@/ui/components/LoadingModal";
import QueryGuideModal from "@/ui/components/QueryGuideModal";
import SetupGuide from "@/ui/components/SetupGuide";
import Sidebar from "@/ui/components/Sidebar";
import StorageUnlockModal from "@/ui/components/StorageUnlockModal";
import UpdateNotice from "@/ui/components/UpdateNotice";
import { useConnections } from "@/ui/hooks";
import i18n from "@/ui/i18n";
import { Statistics } from "@/ui/pages/Statistics";
import {
  ConnectionsProvider,
  DarkModeProvider,
  LanguageProvider,
  ModalProvider,
  ElectronProvider,
  StorageProvider
} from "@/ui/providers";

const WhenConnected = ({ children }: { children: ReactNode }) => {
  const { isConnected } = useConnections();
  return isConnected ? children : <Navigate to="/" replace />;
};

const App = () => (
  <I18nextProvider i18n={i18n}>
    <ElectronProvider>
      <StorageProvider>
        <LanguageProvider>
          <DarkModeProvider>
            <ModalProvider>
              <ConnectionsProvider>
                <div className="flex h-screen flex-col">
                  <Header />
                  <div className="flex min-h-0 flex-1">
                    <Sidebar />
                    <main className="flex min-w-0 flex-1">
                      <Routes>
                        <Route
                          path="/panel"
                          element={
                            <WhenConnected>
                              <KeyList />
                            </WhenConnected>
                          }
                        />
                        <Route
                          path="/statistics"
                          element={
                            <WhenConnected>
                              <Statistics />
                            </WhenConnected>
                          }
                        />
                        <Route path="*" element={<ConnectionHome />} />
                      </Routes>
                    </main>
                  </div>
                </div>
                <ConnectionModal />
                <KeyModal />
                <SetupGuide />
                <QueryGuideModal />
                <UpdateNotice />
                <LoadingModal />
                <AlertModal />
                <StorageUnlockModal />
              </ConnectionsProvider>
            </ModalProvider>
          </DarkModeProvider>
        </LanguageProvider>
      </StorageProvider>
    </ElectronProvider>
  </I18nextProvider>
);

export default App;
