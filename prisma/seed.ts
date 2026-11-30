import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

const DIA = 24 * 60 * 60 * 1000;

// Las contraseñas llegan por entorno para no publicarlas en el repositorio
function contrasena(variable: string): string {
  const valor = process.env[variable];
  if (!valor || valor.length < 8) {
    throw new Error(`Define ${variable} (mínimo 8 caracteres) antes de correr el seed.`);
  }
  return valor;
}

interface TagSemilla {
  code: string;
  name: string;
  description: string;
  points: number;
  latitude: number;
  longitude: number;
  cardTitle: string;
  cardFunFact: string;
  clue?: string;
  answer?: string;
}

// Coordenadas de prueba: ajustarlas desde el panel admin al lugar real de cada sticker
const BASE = { latitude: 5.0601, longitude: -75.4925 };

const TAGS: TagSemilla[] = [
  {
    code: 'NFC-MAN-001',
    name: 'Torre de Herveo',
    description: 'Sticker visible cerca de la estructura de la torre.',
    points: 15,
    ...BASE,
    cardTitle: 'Monumento Torre del Cable',
    cardFunFact: 'La torre hacía parte del cable aéreo que transportaba café.',
  },
  {
    code: 'NFC-MAN-002',
    // El nombre no puede delatar la respuesta del acertijo
    name: 'Tesoro del centro',
    description: 'Sticker oculto: resuelve el acertijo para verlo en el mapa.',
    points: 30,
    latitude: 5.0689,
    longitude: -75.5174,
    cardTitle: 'Catedral Basílica',
    cardFunFact: 'Es una de las catedrales más altas de América.',
    clue: '¿Cuál es el gran templo frente a la Plaza de Bolívar de Manizales? (2 palabras)',
    answer: 'Catedral Basílica',
  },
  // Puntos de práctica separados unos 100 m para probar mapa, escaneo y álbum
  ...Array.from({ length: 10 }, (_, i) => {
    const numero = i + 3;
    return {
      code: `NFC-MAN-${String(numero).padStart(3, '0')}`,
      name: `Punto El Cable ${i + 1}`,
      description: 'Punto de práctica en la zona de El Cable.',
      points: 10,
      latitude: BASE.latitude + (Math.floor(i / 5) + 1) * 0.0009,
      longitude: BASE.longitude + ((i % 5) - 2) * 0.0009,
      cardTitle: `Cazador de El Cable ${i + 1}`,
      cardFunFact: 'Carta de práctica del evento de lanzamiento.',
    };
  }),
];

// Jugadores de prueba y los tags que ya encontraron (para que el ranking no salga vacío)
const JUGADORES = [
  { nickname: 'jugador_prueba', email: 'jugador@nfhunter.com', encontrados: [] as string[] },
  { nickname: 'andres_hunter', email: 'andres@example.com', encontrados: ['NFC-MAN-003'] },
  { nickname: 'felipe_explorer', email: 'felipe@example.com', encontrados: ['NFC-MAN-001', 'NFC-MAN-004'] },
];

async function main() {
  const claveAdmin = contrasena('SEED_ADMIN_PASSWORD');
  const claveJugador = contrasena('SEED_PLAYER_PASSWORD');

  // El seed borra todo: sobre una base con datos hay que pedirlo a propósito
  if ((await prisma.user.count()) > 0 && process.env.SEED_RESET !== 'true') {
    throw new Error('La base ya tiene datos. Usa SEED_RESET=true si quieres borrarlos.');
  }

  await prisma.chatMessage.deleteMany();
  await prisma.tagRiddleSolve.deleteMany();
  await prisma.scansHistory.deleteMany();
  await prisma.nfcTag.deleteMany();
  await prisma.user.deleteMany();
  await prisma.event.deleteMany();

  const ahora = Date.now();
  const evento = await prisma.event.create({
    data: {
      name: 'Lanzamiento NFHunter Manizales',
      description: 'Evento beta para buscar tags en El Cable y la Avenida Santander.',
      startDate: new Date(ahora),
      endDate: new Date(ahora + 45 * DIA),
    },
  });

  // Un evento próximo permite probar el recordatorio de "1 hora antes"
  await prisma.event.create({
    data: {
      name: 'Cacería nocturna',
      description: 'Próximo evento: activa el recordatorio para no perdértelo.',
      startDate: new Date(ahora + 3 * DIA),
      endDate: new Date(ahora + 4 * DIA),
    },
  });

  await prisma.user.create({
    data: {
      nickname: 'admin_manizales',
      email: 'admin@nfhunter.com',
      passwordHash: await bcrypt.hash(claveAdmin, 10),
      role: 'ADMIN',
      levelTitle: 'Administrador del Juego',
    },
  });

  for (const tag of TAGS) {
    await prisma.$executeRaw`
      INSERT INTO "nfc_tags" ("id", "code", "name", "description", "points_reward", "location", "is_hidden", "clue_text", "riddle_answer", "card_title", "card_fun_fact", "event_id")
      VALUES (
        gen_random_uuid(), ${tag.code}, ${tag.name}, ${tag.description}, ${tag.points},
        ST_SetSRID(ST_MakePoint(${tag.longitude}, ${tag.latitude}), 4326)::geography,
        ${tag.answer !== undefined}, ${tag.clue ?? null}, ${tag.answer ?? null},
        ${tag.cardTitle}, ${tag.cardFunFact}, ${evento.id}
      )
    `;
  }

  const passwordHash = await bcrypt.hash(claveJugador, 10);
  for (const { encontrados, ...datos } of JUGADORES) {
    const jugador = await prisma.user.create({ data: { ...datos, passwordHash } });
    for (const code of encontrados) {
      // El puntaje sale de los escaneos, igual que en el juego
      await prisma.$executeRaw`
        INSERT INTO "scans_history" ("id", "user_id", "tag_id", "user_location", "points_earned")
        SELECT gen_random_uuid(), ${jugador.id}::uuid, id, location, points_reward
        FROM "nfc_tags" WHERE code = ${code}
      `;
    }
    const suma = await prisma.scansHistory.aggregate({
      where: { userId: jugador.id },
      _sum: { pointsEarned: true },
    });
    await prisma.user.update({
      where: { id: jugador.id },
      data: { totalPoints: suma._sum.pointsEarned ?? 0 },
    });
  }

  console.log(`Seed listo: ${TAGS.length} tags, 2 eventos, 1 admin y ${JUGADORES.length} jugadores.`);
}

main()
  .catch((e) => {
    console.error('Error ejecutando el seed:', e.message);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
