import React from "react";

/** Le logo officiel d'une application (sources dans `assets/connections`). */
export const AppLogo: React.FC<{
  connection: { logo: string };
  size: number;
}> = ({ connection, size }) => (
  <img
    src={connection.logo}
    alt=""
    width={size}
    height={size}
    className="shrink-0 object-contain"
  />
);
