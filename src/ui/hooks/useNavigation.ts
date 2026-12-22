import { useNavigate } from "react-router-dom";

import { useConnections } from "./useConnections";
import { Connection } from "@/ui/contexts";

/** Moves between screens, loading what each one needs before showing it. */
export const useNavigation = () => {
  const navigate = useNavigate();
  const { handleChoseConnection, handleDisconnect, handleLoadServerData } =
    useConnections();

  return {
    openKeys: (query?: string) => navigate("/panel", { state: { query } }),
    openStatistics: async () => {
      if (await handleLoadServerData()) navigate("/statistics");
    },
    connect: async (connection: Connection) => {
      if (await handleChoseConnection(connection)) navigate("/panel");
    },
    disconnect: () => {
      handleDisconnect();
      navigate("/");
    }
  };
};
