CREATE TABLE participant_achievements (
  participant_id uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  achievement_id uuid NOT NULL REFERENCES achievements(id) ON DELETE CASCADE,
  awarded_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (participant_id, achievement_id)
);
INSERT INTO achievements(id,code,title,player_formula,check_method,points,award_mode,confirmed_by)
VALUES(gen_random_uuid(),'ПРОФЕССИОНАЛЬНАЯ_ВЕРШИНА','Профессиональная вершина','«Вы достигли 3-го уровня профессии».','Отметка «уровень 3» в карточке игрока.',400,'Один раз на игрока','Карьерный центр')
ON CONFLICT(code) DO NOTHING;
INSERT INTO participant_achievements(participant_id, achievement_id)
SELECT p.id,a.id FROM participants p JOIN achievements a ON a.code='ПРОФЕССИОНАЛЬНАЯ_ВЕРШИНА' WHERE p.career_level >= 3;
