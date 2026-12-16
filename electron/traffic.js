const { queryXrayStats, openSingBoxTraffic } = require("./core-runner");

function createTrafficController({ sendTraffic, pushLog }) {
  let trafficSession = null;

  function stopTraffic() {
    if (trafficSession) {
      try {
        trafficSession.stop();
      } catch {
        // ignore
      }
      trafficSession = null;
    }
    sendTraffic({ up: 0, down: 0, upTotal: 0, downTotal: 0 });
  }

  function startXrayTraffic(xrayPath, apiPort) {
    stopTraffic();
    let last = null;
    let inFlight = false;
    const timer = setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      const current = await queryXrayStats(xrayPath, apiPort);
      inFlight = false;
      if (!current) return;
      const previous = last || current;
      last = current;
      sendTraffic({
        up: Math.max(0, current.up - previous.up),
        down: Math.max(0, current.down - previous.down),
        upTotal: current.up,
        downTotal: current.down,
      });
    }, 1000);
    trafficSession = { stop: () => clearInterval(timer) };
  }

  function startSingBoxTraffic(port, secret) {
    stopTraffic();
    let errorLogged = false;
    let upTotal = 0;
    let downTotal = 0;
    const stop = openSingBoxTraffic(
      port,
      secret,
      (sample) => {
        const up = Math.max(0, Number(sample.up) || 0);
        const down = Math.max(0, Number(sample.down) || 0);
        upTotal += up;
        downTotal += down;
        sendTraffic({ up, down, upTotal, downTotal });
      },
      (err) => {
        if (errorLogged) return;
        errorLogged = true;
        pushLog(`[EvilCore] Статистика трафика недоступна: ${err?.message || err}`);
      }
    );
    trafficSession = { stop };
  }

  return { stopTraffic, startXrayTraffic, startSingBoxTraffic };
}

module.exports = { createTrafficController };
