<?php

namespace App\Http\Controllers\Project;

use App\Http\Controllers\Controller;
use App\Http\Requests\Project\DuplicateProjectRequest;
use App\Models\Project;
use App\Support\ProjectDuplicator;
use Illuminate\Http\RedirectResponse;

/**
 * プロジェクトを、選んだ範囲だけ写して複製する
 */
class ProjectDuplicateController extends Controller
{
    public function __invoke(DuplicateProjectRequest $request, Project $project): RedirectResponse
    {
        $copy = (new ProjectDuplicator($project, $request->user(), $request->parts()))
            ->duplicate($request->validated('copy_name'));

        return redirect()
            ->route('projects.show', $copy)
            ->with('toast', ['message' => 'プロジェクトを複製しました']);
    }
}
