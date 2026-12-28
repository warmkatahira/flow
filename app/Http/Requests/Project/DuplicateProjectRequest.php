<?php

namespace App\Http\Requests\Project;

use App\Enums\ProjectCopyPart;
use Illuminate\Auth\Access\Response;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;

class DuplicateProjectRequest extends FormRequest
{
    /** 同じ画面の設定のフォームとエラーが混ざらないように分ける */
    protected $errorBag = 'duplicate';

    public function authorize(): Response
    {
        return Gate::inspect('duplicate', $this->route('project'));
    }

    /**
     * @return array<string, array<int, mixed>>
     */
    public function rules(): array
    {
        return [
            // 設定のフォームの name と old() が混ざらないように名前を変えている
            'copy_name' => ['required', 'string', 'max:255'],
            'parts' => ['array'],
            'parts.*' => [Rule::enum(ProjectCopyPart::class)],
        ];
    }

    /**
     * @return list<ProjectCopyPart>
     */
    public function parts(): array
    {
        return ProjectCopyPart::resolve($this->validated('parts', []));
    }

    /**
     * @return array<string, string>
     */
    public function attributes(): array
    {
        return [
            'copy_name' => 'プロジェクト名',
            'parts' => '複製する範囲',
        ];
    }
}
