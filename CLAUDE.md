# CLAUDE.md

## Qué es este proyecto

Un coach de ajedrez open source para **analizar TUS partidas usando TU modelo de IA**.
Importas tus partidas de chess.com (y lichess), Stockfish las analiza y tienes al lado un chat
con tu propio Claude (o ChatGPT, más adelante) que te explica la partida **sobre el tablero**.

Pitch: "como chess.com Diamond, pero con el Claude o ChatGPT que ya pagas, sin créditos ni suscripciones".

### El problema que resuelve
1. La revisión con explicaciones de chess.com es de pago, y las alternativas con coach de IA suelen ir por créditos o suscripción.
2. Si le pasas el PGN a Claude en un chat normal, sus explicaciones son buenas, pero dice "Rd4" y no lo ves en ningún tablero.
3. Las herramientas open source existentes suelen pedir API key, no importan de chess.com o resuelven solo una parte (análisis, informes o un servidor MCP suelto), sin una experiencia integrada en el tablero.

### Usuario objetivo
Jugadores de chess.com/lichess que ya pagan Claude Pro/Max o ChatGPT Plus, normalmente técnicos
(tienen o pueden instalar Claude Code / Codex), y que no quieren pagar otra suscripción.
El primer usuario es el propio autor.

## Principios de producto (no negociables)

1. **Una sola pantalla es el producto: la vista de análisis de una partida.** Tablero + barra de evaluación + lista de jugadas a la izquierda, chat a la derecha. Todo lo demás (lista de partidas, puzzles, estadísticas) es una forma de llegar a esta vista o un extra posterior. Nada de "mil secciones sueltas".
2. **Sin API key obligatoria.** La IA la pone el usuario a través del CLI que ya tiene con su suscripción (Claude Code primero; Codex después). API key y Ollama serán opciones secundarias más adelante.
3. **Stockfish da los hechos y el LLM los explica.** El modelo nunca calcula variantes de memoria: recibe la partida anotada por Stockfish y puede pedir evaluaciones nuevas mediante herramientas. Si algo no lo respalda el motor, no se afirma como cierto.
4. **Todo lo que dice el modelo se puede ver.** Cada jugada que menciona el modelo es clicable y se muestra en el tablero. El modelo además puede manejar el tablero: ir a una jugada, dibujar flechas, mostrar variantes.
5. **Transparencia del contexto.** La cabecera del chat muestra siempre con qué está conectado y qué ve, por ejemplo: "Claude Code · viendo tu partida vs X · jugada 23".
6. **Importar sin fricción.** Escribes tu usuario de chess.com y ves tus partidas. Sin tokens ni configuración (la API pública de chess.com no requiere autenticación).
7. **Una interfaz que dé ganas de usar.** Es parte del producto y del marketing (se enseña en vídeo en Twitter). Referencias visuales: tablero de lichess, Game Review de chess.com. Nada de estética genérica "hecha por IA".

## Experiencia de la vista de análisis

1. El usuario abre una partida. Stockfish empieza a analizar todas las jugadas y se ve el progreso: las jugadas se van clasificando (imprecisión / error / error grave) y la gráfica de evaluación se va dibujando.
2. Al terminar, el modelo da un resumen corto con los 3 o 4 momentos decisivos. Cada momento es clicable y lleva el tablero a esa posición.
3. El usuario pregunta ("¿por qué Rd3 es mala?"). El modelo lleva el tablero a la jugada, dibuja la refutación y reproduce la variante.
4. El usuario mueve piezas para probar ideas. Stockfish evalúa la posición al momento, el modelo ve la posición actual y comenta.
5. Con un clic se vuelve a la línea real de la partida.

## Arquitectura (propuesta, a confirmar en el plan inicial)

- **Frontend web** (TypeScript). Tablero: `chessground`. Reglas y notación: `chess.js`. Stockfish en WASM (Web Worker) para el análisis de la partida.
- **Servidor local** (Node + TypeScript) que:
  - Lanza el CLI del usuario en modo headless (`claude -p` con `--output-format stream-json`; sesión persistente por partida) y retransmite la respuesta por streaming al chat mediante WebSocket.
  - Expone un **servidor MCP propio** con las herramientas del tablero, que se le pasa a Claude Code con `--mcp-config`.
  - Sincroniza el estado del tablero entre frontend, MCP y modelo.
- **Herramientas MCP** (nombres orientativos):
  - `get_game_context`: PGN, metadatos y análisis de Stockfish por jugada (eval, mejor jugada, pérdida, clasificación, línea principal).
  - `get_current_position`: FEN y jugada en la que está el usuario.
  - `go_to_move(ply)`
  - `draw_arrows / highlight_squares`
  - `show_variation(from_ply, moves[])`
  - `evaluate_position(fen, depth?)`: Stockfish bajo demanda.
  - `is_legal_move(fen, move)`
- **Jugadas clicables**: el system prompt pide al modelo que marque cada jugada que mencione con un formato estructurado (por ejemplo `[[Cf5|ply=45]]` o con el FEN de origen), y el frontend lo convierte en un enlace que se puede pasar con el ratón o pulsar. No intentes adivinar la notación libre en el texto.
- **Seguridad**: el CLI lanzado por la app solo debe tener permitidas las herramientas del MCP de ajedrez (`--allowedTools` restringido). Nunca Bash, edición de archivos ni acceso a la red. Es el ordenador del usuario.
- **Decisión abierta**: dónde vive el Stockfish que usa `evaluate_position` (en el navegador y se pide por WebSocket, o una segunda instancia en el servidor). Debe haber una sola fuente de verdad para las evaluaciones que se le enseñan al modelo.

## Roadmap

- **Fase 0, prototipo de riesgo (lo primero):** tablero mínimo + Claude Code headless + MCP con `go_to_move` y `draw_arrows`. Objetivo: confirmar que Claude, con la suscripción y sin API key, maneja el tablero con soltura. Puede ser feo.
- **Fase 1, MVP:** pegar PGN → análisis Stockfish completo → chat con contexto anotado → jugadas clicables → herramientas MCP completas → cabecera de contexto.
- **Fase 2, lanzamiento:** importar desde chess.com por nombre de usuario (y lichess), lista de partidas, interfaz pulida, instalación con un comando (`npx ...`), README con GIF/vídeo.
- **Después:** soporte para Codex (`codex exec`), API key y Ollama como alternativas, puzzles generados a partir de tus propios errores (con feedback inmediato: correcto/incorrecto, reintentar, pista).

Fuera del alcance por ahora: cuentas de usuario, backend en la nube, monetización, app móvil.

## Convenciones

- Open source, licencia **GPLv3 o AGPLv3** (Stockfish y chessground son GPLv3). No añadas dependencias con licencias incompatibles sin avisar.
- Código, comentarios, commits y README **en inglés** (proyecto público). Las conversaciones conmigo pueden ser en español.
- TypeScript estricto. Pasos pequeños y verificables, con un commit por paso que funcione.
- Antes de implementar algo no trivial, propón el enfoque y espera mi confirmación.
- No subas nunca secretos, tokens ni partidas privadas al repo.
- La instalación y el README son parte del producto: deben funcionar a la primera.

## Alcance

Prioriza alcance pequeño y terminado frente a ambicioso y a medias. Si una tarea crece, avisa y propón recortarla.
