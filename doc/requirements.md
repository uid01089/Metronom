# Requirements: Metronom WebApp

Kurze Anforderungsbeschreibung für die Metronom-Webanwendung.
Verwandte Dokumente: `doc/architecture.md` (derzeit nicht vorhanden), `doc/design.md` (derzeit nicht vorhanden).

## Funktionale Anforderungen

### REQ-001 Metronom starten und stoppen

- Beschreibung: Das System muss dem Nutzer ermöglichen, die Metronom-Wiedergabe zu starten und zu stoppen.
- Akzeptanzkriterien:
  - Ein Bedienelement startet die Wiedergabe; ein Bedienelement stoppt sie wieder.
  - Während der Wiedergabe werden Schläge gemäß der aktuellen Konfiguration ausgegeben.
  - Nach dem Stoppen werden keine weiteren Schläge ausgegeben und die Schlaganzeige wird zurückgesetzt.
- Abhängigkeiten: REQ-002, REQ-003, REQ-004.

### REQ-002 Tempo einstellen

- Beschreibung: Das System muss dem Nutzer ermöglichen, das Tempo in Schlägen pro Minute (BPM) einzustellen.
- Akzeptanzkriterien:
  - Das Tempo ist über die UI einstellbar (Bereich 30–240 BPM).
  - Der aktuell eingestellte BPM-Wert ist sichtbar.
  - Das eingestellte Tempo bestimmt den zeitlichen Abstand der ausgegebenen Schläge.
- Abhängigkeiten: keine.

### REQ-003 Taktart und Schlaganzahl einstellen

- Beschreibung: Das System muss dem Nutzer ermöglichen, die Taktart bzw. die Anzahl der Schläge pro Takt einzustellen.
- Akzeptanzkriterien:
  - Gängige Taktarten sind auswählbar (mindestens 2/4, 3/4, 4/4, 6/8).
  - Die Anzahl der Schläge pro Takt ist einstellbar (mindestens 1–12).
  - Die Schlagliste passt sich an die gewählte Schlaganzahl an.
- Abhängigkeiten: REQ-004.

### REQ-004 Schläge individuell konfigurieren

- Beschreibung: Das System muss dem Nutzer ermöglichen, für jeden einzelnen Schlag festzulegen, ob ein Ton und/oder ein Blitzlicht ausgegeben wird.
- Akzeptanzkriterien:
  - Für jeden Schlag ist ein Ton wählbar (mindestens: Akzent, normaler Ton/Beep, kein Ton).
  - Für jeden Schlag ist ein Blitzlicht unabhängig vom Ton aktivierbar/deaktivierbar.
  - Ein Schlag kann nur Ton, nur Blitz, beides oder keines ausgeben.
  - Eine 4/4-Beispielkonfiguration ist abbildbar: Schlag 1 Beep, Schlag 2 Blitz, Schlag 3 Beep, Schlag 4 Blitz.
- Abhängigkeiten: REQ-003.

### REQ-005 Aktuellen Schlag visuell anzeigen

- Beschreibung: Das System muss den aktuellen Schlag während der Wiedergabe sichtbar darstellen.
- Akzeptanzkriterien:
  - Der aktive Schlag wird in der UI eindeutig hervorgehoben.
  - Wenn für den aktiven Schlag Blitzlicht aktiviert ist, wird ein deutlich sichtbares Blitz-Signal angezeigt.
- Abhängigkeiten: REQ-001, REQ-004.

## Nicht-funktionale Anforderungen

### REQ-NF-001 Web-App ohne Backend

- Beschreibung: Das System muss als Web-Anwendung im Browser lauffähig sein.
- Akzeptanzkriterien:
  - Die Anwendung ist über eine HTML-Seite (statisch) nutzbar.
  - Es ist keine serverseitige Logik oder Datenbank erforderlich.

### REQ-NF-002 Einfache Bedienbarkeit

- Beschreibung: Die wesentlichen Funktionen müssen auf einer Seite verständlich bedienbar sein.
- Akzeptanzkriterien:
  - Tempo, Takt/Schlaganzahl, Start/Stop und die Schlagkonfiguration sind ohne Navigation erreichbar.
  - Bedienelemente sind beschriftet.

### REQ-NF-003 Browser-Kompatibilität

- Beschreibung: Das System muss in aktuellen gängigen Browsern funktionieren.
- Akzeptanzkriterien:
  - Die Anwendung funktioniert in aktuellen Versionen von Chrome, Firefox und Edge.
  - Tonausgabe wird erst nach einer Nutzerinteraktion gestartet, sofern der Browser dies erfordert.
