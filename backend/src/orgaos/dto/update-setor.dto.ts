import { IsString, IsOptional, IsUUID, MaxLength, MinLength } from 'class-validator';

export class UpdateSetorDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  codigo?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  nome?: string;

  /** Chefe do setor (usuário do mesmo órgão). `null` remove (IsOptional aceita null). */
  @IsOptional()
  @IsUUID()
  chefe_usuario_id?: string | null;

  /** Secretaria (unidade do órgão) do setor; `null` desfaz o vínculo. */
  @IsOptional()
  @IsUUID()
  unidade_id?: string | null;
}
