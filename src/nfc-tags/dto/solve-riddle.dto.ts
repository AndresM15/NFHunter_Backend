import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class SolveRiddleDto {
  @ApiProperty({ example: 'Catedral Basílica', description: 'Respuesta propuesta para el acertijo del tag oculto' })
  @IsString()
  @IsNotEmpty({ message: 'Escribe una respuesta.' })
  @MaxLength(120, { message: 'La respuesta no puede superar 120 caracteres.' })
  answer!: string;
}
