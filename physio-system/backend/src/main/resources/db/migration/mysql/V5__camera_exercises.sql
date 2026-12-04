-- Camera-monitored exercises backed by the on-device rule-based analyzers in
-- frontend/src/core/exercises (shoulderFlexion, elbowFlexion, kneeExtensionSeated, miniSquat,
-- hipAbductionStanding). Thresholds live in the analyzer defaults; analysis_config_json only
-- records the camera view and can override any threshold per exercise.
--
-- Additive only: every INSERT is guarded by NOT EXISTS, so no existing row is changed and the
-- migration is safe on a database where an exercise with the same analyzer key already exists.

-- Forward Shoulder Raise
INSERT INTO exercises (name, description, analyzer_key, instructions, camera_setup, body_region, default_reps,
                       analysis_config_json, category, difficulty_level)
SELECT 'Forward Shoulder Raise',
       'Standing shoulder flexion: raise one straight arm forward to shoulder height, hold, then lower with control.',
       'shoulder_flexion',
       CONCAT('Stand side-on to the camera with your arm relaxed by your side, thumb pointing forward.', CHAR(10), 'Keep your elbow straight and your back still.', CHAR(10), 'Raise your arm in front of you up to shoulder height.', CHAR(10), 'Hold for one second.', CHAR(10), 'Lower your arm slowly back to your side.'),
       'Place the phone 2-3 m away at chest height, side-on to you. Your shoulder, arm, hand and hip on that side must be visible.',
       'Shoulder', 10, CAST('{"version":1,"view":"SIDE"}' AS JSON), 'Upper limb', 'EASY' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM exercises WHERE analyzer_key = 'shoulder_flexion');

INSERT INTO exercise_parameters (exercise_id, code, label, measurement_type, unit, range_measurement,
                                 min_valid, max_valid, normal_min, normal_max, higher_is_better, cv_metric_key, sort_order)
SELECT e.id, 'shoulder_flexion_peak', 'Shoulder flexion (highest angle)', 'ANGLE', 'deg', FALSE, 0, 200, NULL, NULL, TRUE, 'meanPeakShoulderFlexionDeg', 1
FROM exercises e
WHERE e.analyzer_key = 'shoulder_flexion'
  AND NOT EXISTS (SELECT 1 FROM exercise_parameters p WHERE p.exercise_id = e.id AND p.code = 'shoulder_flexion_peak');

INSERT INTO exercise_parameters (exercise_id, code, label, measurement_type, unit, range_measurement,
                                 min_valid, max_valid, normal_min, normal_max, higher_is_better, cv_metric_key, sort_order)
SELECT e.id, 'repetitions', 'Repetitions completed', 'REPETITIONS', 'count', FALSE, 0, 500, NULL, NULL, TRUE, NULL, 2
FROM exercises e
WHERE e.analyzer_key = 'shoulder_flexion'
  AND NOT EXISTS (SELECT 1 FROM exercise_parameters p WHERE p.exercise_id = e.id AND p.code = 'repetitions');

-- Elbow Flexion
INSERT INTO exercises (name, description, analyzer_key, instructions, camera_setup, body_region, default_reps,
                       analysis_config_json, category, difficulty_level)
SELECT 'Elbow Flexion',
       'Elbow bend (biceps curl), with or without a light weight: bring the hand up toward the shoulder while the upper arm stays still.',
       'elbow_flexion',
       CONCAT('Stand or sit side-on to the camera, arm hanging straight by your side.', CHAR(10), 'Keep your elbow tucked in against your side.', CHAR(10), 'Bend your elbow, bringing your hand up toward your shoulder.', CHAR(10), 'Pause briefly at the top.', CHAR(10), 'Lower your hand slowly until the arm is straight again.'),
       'Place the phone 2 m away at waist height, side-on to you. Your shoulder, elbow, hand and hip on that side must be visible.',
       'Elbow', 12, CAST('{"version":1,"view":"SIDE"}' AS JSON), 'Upper limb', 'EASY' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM exercises WHERE analyzer_key = 'elbow_flexion');

INSERT INTO exercise_parameters (exercise_id, code, label, measurement_type, unit, range_measurement,
                                 min_valid, max_valid, normal_min, normal_max, higher_is_better, cv_metric_key, sort_order)
SELECT e.id, 'elbow_flexion_peak', 'Elbow flexion (highest angle)', 'ANGLE', 'deg', FALSE, 0, 180, NULL, NULL, TRUE, 'meanPeakElbowFlexionDeg', 1
FROM exercises e
WHERE e.analyzer_key = 'elbow_flexion'
  AND NOT EXISTS (SELECT 1 FROM exercise_parameters p WHERE p.exercise_id = e.id AND p.code = 'elbow_flexion_peak');

INSERT INTO exercise_parameters (exercise_id, code, label, measurement_type, unit, range_measurement,
                                 min_valid, max_valid, normal_min, normal_max, higher_is_better, cv_metric_key, sort_order)
SELECT e.id, 'repetitions', 'Repetitions completed', 'REPETITIONS', 'count', FALSE, 0, 500, NULL, NULL, TRUE, NULL, 2
FROM exercises e
WHERE e.analyzer_key = 'elbow_flexion'
  AND NOT EXISTS (SELECT 1 FROM exercise_parameters p WHERE p.exercise_id = e.id AND p.code = 'repetitions');

-- Seated Knee Extension
INSERT INTO exercises (name, description, analyzer_key, instructions, camera_setup, body_region, default_reps,
                       analysis_config_json, category, difficulty_level)
SELECT 'Seated Knee Extension',
       'Seated knee straightening (long arc quad): straighten one knee fully, hold, then lower with control while the thigh stays on the chair.',
       'knee_extension_seated',
       CONCAT('Sit tall on a firm chair, side-on to the camera, feet flat on the floor.', CHAR(10), 'Keep your back against the chair and your thigh resting on the seat.', CHAR(10), 'Slowly straighten one knee as far as you can.', CHAR(10), 'Hold for two seconds.', CHAR(10), 'Lower your foot slowly back to the floor.', CHAR(10), 'Stop if you feel sharp pain.'),
       'Place the phone 2 m away at seat height, side-on to you. Your shoulder, hip, knee and ankle on that side must be visible.',
       'Knee', 10, CAST('{"version":1,"view":"SIDE"}' AS JSON), 'Lower limb', 'EASY' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM exercises WHERE analyzer_key = 'knee_extension_seated');

INSERT INTO exercise_parameters (exercise_id, code, label, measurement_type, unit, range_measurement,
                                 min_valid, max_valid, normal_min, normal_max, higher_is_better, cv_metric_key, sort_order)
SELECT e.id, 'knee_extension_peak', 'Knee extension (best angle)', 'ANGLE', 'deg', FALSE, 0, 200, NULL, NULL, TRUE, 'meanPeakKneeExtensionDeg', 1
FROM exercises e
WHERE e.analyzer_key = 'knee_extension_seated'
  AND NOT EXISTS (SELECT 1 FROM exercise_parameters p WHERE p.exercise_id = e.id AND p.code = 'knee_extension_peak');

INSERT INTO exercise_parameters (exercise_id, code, label, measurement_type, unit, range_measurement,
                                 min_valid, max_valid, normal_min, normal_max, higher_is_better, cv_metric_key, sort_order)
SELECT e.id, 'repetitions', 'Repetitions completed', 'REPETITIONS', 'count', FALSE, 0, 500, NULL, NULL, TRUE, NULL, 2
FROM exercises e
WHERE e.analyzer_key = 'knee_extension_seated'
  AND NOT EXISTS (SELECT 1 FROM exercise_parameters p WHERE p.exercise_id = e.id AND p.code = 'repetitions');

-- Mini Squat
INSERT INTO exercises (name, description, analyzer_key, instructions, camera_setup, body_region, default_reps,
                       analysis_config_json, category, difficulty_level)
SELECT 'Mini Squat',
       'Partial squat to about 60 degrees of knee bend: hips back, chest up, heels down, then stand tall again.',
       'mini_squat',
       CONCAT('Stand side-on to the camera, feet hip-width apart. Hold a chair for balance if you need to.', CHAR(10), 'Push your hips back and bend your knees, as if sitting back into a chair.', CHAR(10), 'Keep your chest up and your heels on the floor.', CHAR(10), 'Stop about halfway down and pause briefly.', CHAR(10), 'Stand up tall again.', CHAR(10), 'Stop if you feel sharp pain.'),
       'Place the phone 2-3 m away at hip height, side-on to you. Your whole body, from shoulders to feet, must be visible.',
       'Knee', 10, CAST('{"version":1,"view":"SIDE"}' AS JSON), 'Lower limb', 'MODERATE' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM exercises WHERE analyzer_key = 'mini_squat');

INSERT INTO exercise_parameters (exercise_id, code, label, measurement_type, unit, range_measurement,
                                 min_valid, max_valid, normal_min, normal_max, higher_is_better, cv_metric_key, sort_order)
SELECT e.id, 'knee_flexion_squat_peak', 'Knee flexion in squat (deepest angle)', 'ANGLE', 'deg', FALSE, 0, 180, NULL, NULL, TRUE, 'meanPeakKneeFlexionDeg', 1
FROM exercises e
WHERE e.analyzer_key = 'mini_squat'
  AND NOT EXISTS (SELECT 1 FROM exercise_parameters p WHERE p.exercise_id = e.id AND p.code = 'knee_flexion_squat_peak');

INSERT INTO exercise_parameters (exercise_id, code, label, measurement_type, unit, range_measurement,
                                 min_valid, max_valid, normal_min, normal_max, higher_is_better, cv_metric_key, sort_order)
SELECT e.id, 'repetitions', 'Repetitions completed', 'REPETITIONS', 'count', FALSE, 0, 500, NULL, NULL, TRUE, NULL, 2
FROM exercises e
WHERE e.analyzer_key = 'mini_squat'
  AND NOT EXISTS (SELECT 1 FROM exercise_parameters p WHERE p.exercise_id = e.id AND p.code = 'repetitions');

-- Standing Hip Abduction
INSERT INTO exercises (name, description, analyzer_key, instructions, camera_setup, body_region, default_reps,
                       analysis_config_json, category, difficulty_level)
SELECT 'Standing Hip Abduction',
       'Standing side leg raise: lift one straight leg out to the side without leaning the body, hold, then lower with control.',
       'hip_abduction_standing',
       CONCAT('Stand facing the camera, holding a chair for balance if you need to.', CHAR(10), 'Keep your upper body upright and your toes pointing forward.', CHAR(10), 'Lift one straight leg out to the side.', CHAR(10), 'Hold for one second.', CHAR(10), 'Lower the leg slowly. Repeat, then change legs.'),
       'Place the phone 2-3 m away at hip height, facing you. Your whole body, from shoulders to feet, must be visible.',
       'Hip', 10, CAST('{"version":1,"view":"FRONT"}' AS JSON), 'Lower limb', 'EASY' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM exercises WHERE analyzer_key = 'hip_abduction_standing');

INSERT INTO exercise_parameters (exercise_id, code, label, measurement_type, unit, range_measurement,
                                 min_valid, max_valid, normal_min, normal_max, higher_is_better, cv_metric_key, sort_order)
SELECT e.id, 'hip_abduction_peak', 'Hip abduction (highest angle)', 'ANGLE', 'deg', FALSE, 0, 90, NULL, NULL, TRUE, 'meanPeakHipAbductionDeg', 1
FROM exercises e
WHERE e.analyzer_key = 'hip_abduction_standing'
  AND NOT EXISTS (SELECT 1 FROM exercise_parameters p WHERE p.exercise_id = e.id AND p.code = 'hip_abduction_peak');

INSERT INTO exercise_parameters (exercise_id, code, label, measurement_type, unit, range_measurement,
                                 min_valid, max_valid, normal_min, normal_max, higher_is_better, cv_metric_key, sort_order)
SELECT e.id, 'repetitions', 'Repetitions completed', 'REPETITIONS', 'count', FALSE, 0, 500, NULL, NULL, TRUE, NULL, 2
FROM exercises e
WHERE e.analyzer_key = 'hip_abduction_standing'
  AND NOT EXISTS (SELECT 1 FROM exercise_parameters p WHERE p.exercise_id = e.id AND p.code = 'repetitions');
