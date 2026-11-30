import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CreateNfcTagDto } from './dto/create-nfc-tag.dto';
import { UpdateNfcTagDto } from './dto/update-nfc-tag.dto';
import { PrismaService } from '../prisma/prisma.service';
import * as crypto from 'crypto';

function nullableText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

// Normalizamos mayúsculas, tildes y espacios extra para no penalizar por escritura.
function normalizeAnswer(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

@Injectable()
export class NfcTagsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(createNfcTagDto: CreateNfcTagDto) {
    const id = crypto.randomUUID(); // Generamos el UUID para el ID
    const {
      code, name, description, pointsReward, latitude, longitude,
      isHidden, clueText, riddleAnswer, cardTitle, cardImageUrl, cardFunFact, eventId
    } = createNfcTagDto;

    // Ejecutamos SQL crudo para poder guardar la latitud y longitud correctamente
    const result = await this.prisma.$queryRaw<any[]>`
      INSERT INTO "nfc_tags" (
        "id", "code", "name", "description", "points_reward", 
        "location", "is_hidden", "clue_text", "riddle_answer", "card_title", 
        "card_image_url", "card_fun_fact", "event_id", "created_at"
      ) VALUES (
        ${id}::uuid, ${code}, ${name}, ${description ?? null}, ${pointsReward ?? 10},
        ST_SetSRID(ST_MakePoint(${longitude}, ${latitude}), 4326)::geography, 
        ${isHidden ?? false}, ${clueText ?? null}, ${nullableText(riddleAnswer)}, ${cardTitle ?? null}, 
        ${cardImageUrl ?? null}, ${cardFunFact ?? null}, ${eventId ?? null}, NOW()
      ) RETURNING id, code, name;
    `;
    
    return result[0];
  }

  async findAll(eventId?: number) {
    // Al pedir los datos, convertimos la ubicación binaria a texto para poder leerla
    return this.prisma.$queryRaw`
      SELECT id, code, name, description, points_reward,
             ST_X(location::geometry) as longitude, ST_Y(location::geometry) as latitude,
             is_hidden, clue_text, riddle_answer, card_title, card_image_url, card_fun_fact, event_id
      FROM "nfc_tags"
      WHERE (${eventId ?? null}::int IS NULL OR event_id = ${eventId ?? null}::int)
    `;
  }

  async findOne(id: string) {
    const result: any = await this.prisma.$queryRaw`
      SELECT id, code, name, description, points_reward,
             ST_X(location::geometry) as longitude, ST_Y(location::geometry) as latitude,
             is_hidden, clue_text, riddle_answer, card_title, card_image_url, card_fun_fact, event_id
      FROM "nfc_tags" WHERE id = ${id}::uuid
    `;

    if (!result || result.length === 0) {
      throw new NotFoundException(`NfcTag con ID ${id} no encontrado`);
    }
    return result[0];
  }

  // Vista del jugador: lo que puede saber de un tag sin haberlo encontrado.
  // - Los ocultos llegan sin coordenadas hasta resolver su acertijo o escanearlo.
  // - Nunca llega el código ni la respuesta del acertijo.
  // - La carta es la recompensa: se revela cuando el jugador ya lo encontró.
  private fetchPlayerTags(userId: string, filters: { eventId?: number; id?: string }) {
    return this.prisma.$queryRaw<any[]>`
      SELECT t.id, t.name, t.description, t.points_reward,
             CASE WHEN t.is_hidden AND r.id IS NULL AND s.id IS NULL THEN NULL ELSE ST_X(t.location::geometry) END AS longitude,
             CASE WHEN t.is_hidden AND r.id IS NULL AND s.id IS NULL THEN NULL ELSE ST_Y(t.location::geometry) END AS latitude,
             t.is_hidden, t.clue_text, t.event_id,
             (t.is_hidden AND t.riddle_answer IS NOT NULL AND btrim(t.riddle_answer) <> '') AS has_riddle,
             (r.id IS NOT NULL) AS riddle_solved,
             (s.id IS NOT NULL) AS found_by_me,
             s.scanned_at AS found_at,
             CASE WHEN s.id IS NULL THEN NULL ELSE t.card_title END AS card_title,
             CASE WHEN s.id IS NULL THEN NULL ELSE t.card_image_url END AS card_image_url,
             CASE WHEN s.id IS NULL THEN NULL ELSE t.card_fun_fact END AS card_fun_fact
      FROM "nfc_tags" t
      LEFT JOIN "scans_history" s ON s.tag_id = t.id AND s.user_id = ${userId}::uuid
      LEFT JOIN "tag_riddle_solves" r ON r.tag_id = t.id AND r.user_id = ${userId}::uuid
      WHERE (${filters.eventId ?? null}::int IS NULL OR t.event_id = ${filters.eventId ?? null}::int)
        AND (${filters.id ?? null}::uuid IS NULL OR t.id = ${filters.id ?? null}::uuid)
      ORDER BY t.created_at
    `;
  }

  findAllForPlayer(userId: string, eventId?: number) {
    return this.fetchPlayerTags(userId, { eventId });
  }

  async findOneForPlayer(id: string, userId: string) {
    const rows = await this.fetchPlayerTags(userId, { id });

    if (rows.length === 0) {
      throw new NotFoundException(`NfcTag con ID ${id} no encontrado`);
    }
    return rows[0];
  }

  async solveRiddle(id: string, userId: string, answer: string) {
    const rows = await this.prisma.$queryRaw<
      { id: string; is_hidden: boolean; riddle_answer: string | null; latitude: number; longitude: number }[]
    >`
      SELECT id, is_hidden, riddle_answer,
             ST_Y(location::geometry) AS latitude,
             ST_X(location::geometry) AS longitude
      FROM "nfc_tags"
      WHERE id = ${id}::uuid
    `;

    if (rows.length === 0) {
      throw new NotFoundException(`NfcTag con ID ${id} no encontrado`);
    }

    const tag = rows[0];
    if (!tag.is_hidden || !nullableText(tag.riddle_answer)) {
      throw new BadRequestException('Este tag no tiene un acertijo por resolver.');
    }

    const propuesta = normalizeAnswer(answer);
    if (!propuesta) {
      throw new BadRequestException('Escribe una respuesta.');
    }

    if (propuesta !== normalizeAnswer(tag.riddle_answer!)) {
      throw new BadRequestException('Respuesta incorrecta. Intenta de nuevo.');
    }

    const solveId = crypto.randomUUID();
    await this.prisma.$executeRaw`
      INSERT INTO "tag_riddle_solves" ("id", "user_id", "tag_id", "solved_at")
      VALUES (${solveId}::uuid, ${userId}::uuid, ${id}::uuid, NOW())
      ON CONFLICT ("user_id", "tag_id") DO NOTHING
    `;

    return {
      solved: true,
      latitude: Number(tag.latitude),
      longitude: Number(tag.longitude),
    };
  }

  // Para el update y remove, te dejo la estructura básica que luego podemos hacer Raw si se actualizan coordenadas
  remove(id: string) {
    return this.prisma.$executeRaw`DELETE FROM "nfc_tags" WHERE id = ${id}::uuid`;
  }

  async update(id: string, updateNfcTagDto: UpdateNfcTagDto) {
    const currentTag = await this.findOne(id);

    const code = updateNfcTagDto.code ?? currentTag.code;
    const name = updateNfcTagDto.name ?? currentTag.name;
    const description = updateNfcTagDto.description !== undefined ? updateNfcTagDto.description : currentTag.description;
    const pointsReward = updateNfcTagDto.pointsReward ?? currentTag.points_reward;
    const isHidden = updateNfcTagDto.isHidden ?? currentTag.is_hidden;
    const clueText = updateNfcTagDto.clueText !== undefined ? updateNfcTagDto.clueText : currentTag.clue_text;
    const riddleAnswer =
      updateNfcTagDto.riddleAnswer !== undefined
        ? nullableText(updateNfcTagDto.riddleAnswer)
        : currentTag.riddle_answer;
    const cardTitle = updateNfcTagDto.cardTitle !== undefined ? updateNfcTagDto.cardTitle : currentTag.card_title;
    const cardImageUrl = updateNfcTagDto.cardImageUrl !== undefined ? updateNfcTagDto.cardImageUrl : currentTag.card_image_url;
    const cardFunFact = updateNfcTagDto.cardFunFact !== undefined ? updateNfcTagDto.cardFunFact : currentTag.card_fun_fact;
    const eventId = updateNfcTagDto.eventId !== undefined ? updateNfcTagDto.eventId : currentTag.event_id;
    
    const latitude = updateNfcTagDto.latitude ?? currentTag.latitude;
    const longitude = updateNfcTagDto.longitude ?? currentTag.longitude;

    const result = await this.prisma.$queryRaw<any[]>`
      UPDATE "nfc_tags" SET
        "code" = ${code},
        "name" = ${name},
        "description" = ${description},
        "points_reward" = ${pointsReward},
        "location" = ST_SetSRID(ST_MakePoint(${longitude}, ${latitude}), 4326)::geography,
        "is_hidden" = ${isHidden},
        "clue_text" = ${clueText},
        "riddle_answer" = ${riddleAnswer},
        "card_title" = ${cardTitle},
        "card_image_url" = ${cardImageUrl},
        "card_fun_fact" = ${cardFunFact},
        "event_id" = ${eventId}
      WHERE "id" = ${id}::uuid
      RETURNING id, code, name;
    `;

    return result[0];
  }
  
}