package db.migration.common;

import com.physio.assistant.maintenance.ExercisePurge;
import org.flywaydb.core.api.migration.BaseJavaMigration;
import org.flywaydb.core.api.migration.Context;

/**
 * Removes the "Fist" exercise for good (on the website, the cloud API and, at their next sync,
 * every kiosk), together with its prescriptions, sessions and results. Runs once; a database
 * without that exercise is left unchanged.
 */
public class V7__Remove_fist_exercise extends BaseJavaMigration {

    @Override
    public void migrate(Context context) throws Exception {
        ExercisePurge.purge(context.getConnection(), ExercisePurge.idsNamed(context.getConnection(), "Fist"));
    }
}
