# ⚓ Naval Fiesta

https://gab20031995.github.io/naval-fiesta/

Batalla naval para jugar en grupo: la **pantalla grande** (TV, proyector o laptop) muestra los mares de todos y cómo se van descubriendo y hundiendo los barcos, y cada jugador usa **su teléfono** para acomodar su flota en secreto y disparar en su turno. De **2 a 4 jugadores**, todos contra todos. Todo corre en el navegador, sin instalar nada.

## Cómo jugar

1. Abre la página del juego en la computadora conectada al proyector o TV.
2. Cada jugador escanea el **código QR** con su teléfono (o entra a la dirección que aparece y escribe el código de sala de 4 letras).
3. Escribe tu nombre y toca **Unirme**. El jugador 1 es el líder: elige el tablero, la regla de acierto y el tiempo por turno, y toca **¡Zarpar!** (también se puede desde la pantalla).
4. Si solo hay un teléfono, agrega a la **🤖 computadora** como rival (puede haber hasta 3 computadoras).

### Acomodar la flota
- Cada teléfono recibe una flota acomodada al azar.
- **Arrastra** un barco para moverlo y **tócalo** para girarlo. **🎲 Al azar** vuelve a acomodar todo.
- Toca **✅ ¡Listo!**. Cuando todos están listos empieza la batalla. Desde la pantalla se puede empezar antes ("barcos al azar para quien falte").

| Tablero | Flota |
|---|---|
| 8×8 | Acorazado (4), 2 Cruceros (3), Lancha (2) |
| 10×10 | Portaaviones (5), Acorazado (4), 2 Cruceros (3), Lancha (2) |

### Batalla
- En tu turno el teléfono vibra. Elige a qué **rival** atacar en las pestañas, toca una **casilla** de su mar y luego **🚀 ¡Fuego!**
- En la pantalla todos ven el disparo: 💦 agua, 🔥 impacto o ✕ barco hundido.
- Según la opción elegida, si aciertas **disparas otra vez** o **pasa el turno**.
- En la pestaña **🛟 Mi flota** ves tus barcos y dónde te han dado. Nadie más los ve.
- Quien pierde todos sus barcos queda fuera. El último con barcos a flote gana.
- Si se acaba el tiempo del turno, pasa al siguiente jugador.

Al final se muestra el podio con impactos, barcos hundidos y puntería de cada jugador, y en la pantalla se revelan todas las flotas.

## Cómo funciona

- Sitio 100 % estático (HTML + JavaScript), ideal para **GitHub Pages**.
- Teléfono ↔ pantalla por **WebRTC** usando [PeerJS](https://peerjs.com/) y su servidor público gratuito de señalización.
- La pantalla es la que lleva el juego: los teléfonos solo reciben lo que pueden ver (su flota y los disparos públicos), así nadie puede espiar las flotas de los demás.
- Funciona mejor con todos en la misma red Wi-Fi, aunque también sirve por datos móviles.

## Desarrollo local

```bash
python3 -m http.server 8080
# abre http://localhost:8080
```

Para probar sin internet puedes correr tu propio PeerServer (`npx peerjs --port 9000`) y abrir `http://localhost:8080/?nfpeer=localhost:9000`.

Librerías incluidas en `lib/` (licencia MIT): PeerJS 1.5.5, qrcode-generator.
