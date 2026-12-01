import { getStore } from "@netlify/blobs";

const STORE_NAME = "shared-cards";
const MAX_PAYLOAD_BYTES = 4.5 * 1024 * 1024; // stay safely under 6 MB sync limit
const ALLOWED_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const ID_RE = /^[A-Za-z0-9_-]{6,32}$/;

function generateCardId() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0"))
    .join("")
    .slice(0, 10);
}

export default async (req, context) => {
  const store = getStore(STORE_NAME);

  if (req.method === "GET") {
    const id = context.params?.id;
    if (!id || !ID_RE.test(id)) {
      return Response.json({ error: "Invalid card ID" }, { status: 400 });
    }

    const card = await store.get(id, { type: "json" });
    if (card === null) {
      return Response.json({ error: "Card not found" }, { status: 404 });
    }

    return Response.json(card, {
      headers: {
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  if (req.method === "POST") {
    const raw = await req.text();
    if (!raw || raw.length > MAX_PAYLOAD_BYTES) {
      return Response.json(
        { error: "Card data is too large. Try smaller photos." },
        { status: 413 }
      );
    }

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return Response.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const texts = {};
    if (body.t && typeof body.t === "object" && !Array.isArray(body.t)) {
      for (const [k, v] of Object.entries(body.t)) {
        if (typeof v === "string" && k.length <= 32) {
          texts[k] = v.slice(0, 1000);
        }
      }
    }

    const images = {};
    if (body.i && typeof body.i === "object" && !Array.isArray(body.i)) {
      for (const [k, v] of Object.entries(body.i)) {
        if (typeof v === "string" && k.length <= 32 && ALLOWED_IMAGE_RE.test(v)) {
          images[k] = v;
        }
      }
    }

    const cardData = {
      t: texts,
      i: images,
      createdAt: new Date().toISOString(),
    };

    try {
      let cardId = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = generateCardId();
        const existing = await store.getMetadata(candidate);
        if (existing !== null) continue;
        await store.setJSON(candidate, cardData);
        cardId = candidate;
        break;
      }

      if (!cardId) {
        return Response.json(
          { error: "Could not allocate a card ID. Please retry." },
          { status: 500 }
        );
      }

      return Response.json({ id: cardId }, { status: 201 });
    } catch (err) {
      console.error("Failed to save card:", err);
      return Response.json(
        { error: "Failed to save card to storage." },
        { status: 500 }
      );
    }
  }

  return Response.json({ error: "Method not allowed" }, { status: 405 });
};

export const config = {
  path: ["/api/cards", "/api/cards/:id"],
  method: ["GET", "POST"],
};
